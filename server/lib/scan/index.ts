import { publicFetch } from 'vite-hub/runtime/fetch'
import { log } from '../log.ts'
import { scanHtml } from './html.ts'
import { probeNuxtEndpoints } from './probe.ts'
import { huntNuxtVersion, scanReferencedJs } from './js.ts'
import { remoteCapture, type CaptureOptions, type VisionResult } from './remote.ts'
import { canonicalDomain } from '../domains.ts'
import { parse as parseHost } from 'tldts'
import type { DetectionResult, DetectionSignal } from './detect.ts'
import type { BlockSignal } from './block.ts'
import { uploadOgImage } from '../og-image.ts'
import { errorMessage } from '../errors.ts'
import { isEgressBlocked } from './egress.ts'
import { POLITE_UA } from './fetch-profile.ts'

/** How the scan attempt itself went, independent of whether the site is Nuxt.
 *  `blocked` means a bot-mitigation wall answered instead of the real page, so the
 *  detection result (and any `is_nuxt = 0`) can't be trusted. It is also the outcome when
 *  the egress guard refused the address (`blockSignal: 'egress-blocked'`). */
export type ScanResultOutcome = 'ok' | 'blocked' | 'error'

const OG_IMAGE_HEAD_TIMEOUT_MS = 5_000

/**
 * HEAD-requests the declared og:image to confirm it's reachable and serves an image
 * content-type. We do this once at scan time so the downstream consumers (Discord embed,
 * dashboard <img>) can trust the URL without their own validation. Returns the validated
 * URL on success or null on any failure mode (network error, non-2xx, non-image type).
 */
async function validateOgImage(url: string): Promise<string | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OG_IMAGE_HEAD_TIMEOUT_MS)
  try {
    const res = await publicFetch(url, {
      method: 'HEAD',
      signal: controller.signal,
      headers: { 'user-agent': POLITE_UA },
    })
    if (!res.ok) return null
    const type = res.headers.get('content-type') || ''
    if (!/^image\//i.test(type)) return null
    return res.url
  }
  catch { return null }
  finally { clearTimeout(timer) }
}

const CONFIDENCE_THRESHOLD = 5

function registrableHostFromUrl(url: string): string | null {
  try {
    const host = new URL(url).hostname
    return parseHost(host).domain || null
  }
  catch { return null }
}

function combine(...resultSignals: DetectionSignal[][]): { signals: DetectionSignal[], confidence: number } {
  const seen = new Set<string>()
  const merged: DetectionSignal[] = []
  for (const list of resultSignals) {
    for (const sig of list) {
      if (seen.has(sig.name)) continue
      seen.add(sig.name)
      merged.push(sig)
    }
  }
  return { signals: merged, confidence: merged.reduce((sum, s) => sum + s.weight, 0) }
}

/**
 * Detection-only outcome: HTML + endpoint probes + JS scan. Cheap (just HTTP calls) so
 * the detect queue can run it at high concurrency. The image fields are always null at this
 * stage; `captureForDomain` fills them in afterwards if the row is Nuxt.
 */
export interface DetectionOutcome {
  domain: string
  detection: DetectionResult
  outcome: ScanResultOutcome
  blockSignal: BlockSignal | null
  httpStatus: number | null
  hostingPlatform: string | null
  hostingCdn: string | null
  finalUrl: string | null
  title: string | null
  description: string | null
  /** og:image origin URL declared by the site. Validated as reachable and image-typed.
   *  The image bytes don't get fetched/uploaded here; `captureForDomain` does that. */
  ogImage: string | null
  redirectedTo: string | null
  error: string | null
}

/**
 * Detection half of a scan: HTML fetch + regex, Nuxt-specific endpoint probes, entry-
 * chunk JS grep. Returns enough state for the caller to persist the detection row and
 * decide whether to enqueue capture. No image work happens here.
 */
export interface DetectOptions {
  /** Widen the version hunt on a confirmed hit from one entry chunk to the full set.
   *  Version sniffing is lossy (a single chunk fetch that times out yields null), which
   *  matters for a refresh sweep where null would otherwise overwrite a known version. */
  deepVersionScan?: boolean
}

export async function detectDomain(domain: string, options: DetectOptions = {}): Promise<DetectionOutcome> {
  const url = `https://${domain}/`

  let html: Awaited<ReturnType<typeof scanHtml>>
  try {
    html = await scanHtml(url)
  }
  catch (err) {
    const refused = isEgressBlocked(err)
    return {
      domain,
      detection: { isNuxt: false, confidence: 0, nuxtVersion: null, signals: [] },
      outcome: refused ? 'blocked' : 'error',
      blockSignal: refused ? 'egress-blocked' : null,
      httpStatus: null,
      hostingPlatform: null,
      hostingCdn: null,
      finalUrl: null,
      title: null,
      description: null,
      ogImage: null,
      redirectedTo: null,
      error: errorMessage(err),
    }
  }

  // If the fetch followed a redirect to a different registrable domain (e.g. a URL
  // shortener or `.link` alias), short-circuit. The destination is a separate site and
  // should be scanned under its own canonical key, not attributed to the shortener.
  const destination = registrableHostFromUrl(html.finalUrl)
  const sourceRegistrable = parseHost(domain).domain || domain
  if (destination && destination !== sourceRegistrable) {
    log.debug(`[detect] ${domain} redirected to ${destination}; deferring detection to that domain`)
    return {
      domain,
      detection: { isNuxt: false, confidence: 0, nuxtVersion: null, signals: [] },
      outcome: 'ok',
      blockSignal: null,
      httpStatus: html.status,
      hostingPlatform: html.hosting.platform,
      hostingCdn: html.hosting.cdn,
      finalUrl: html.finalUrl,
      title: html.title,
      description: html.description,
      ogImage: null,
      redirectedTo: canonicalDomain(new URL(html.finalUrl).hostname),
      error: null,
    }
  }
  // (Fall through to the detection pipeline below.)

  log.debug(`[detect] ${domain} html confidence=${html.detection.confidence} signals=${html.detection.signals.map(s => s.name).join(',')}`)

  let nuxtVersion = html.detection.nuxtVersion
  let signals = [...html.detection.signals]

  // Also probe when the document was walled: the HTML we have is a challenge page, but
  // `/_nuxt/*` is usually served straight past the wall.
  if (html.detection.confidence < CONFIDENCE_THRESHOLD || !nuxtVersion || html.blockSignal) {
    const probe = await probeNuxtEndpoints(html.finalUrl, html.profile)
    if (probe.signals.length > 0) {
      log.debug(`[detect] ${domain} probe hits: ${probe.signals.map(s => s.name).join(', ')}`)
    }
    signals = combine(signals, probe.signals).signals
    if (!nuxtVersion && probe.nuxtVersion) nuxtVersion = probe.nuxtVersion
  }

  let confidence = signals.reduce((sum, s) => sum + s.weight, 0)

  if (confidence < CONFIDENCE_THRESHOLD) {
    const js = await scanReferencedJs(html.html, html.finalUrl, { profile: html.profile })
    if (js.signals.length > 0) {
      log.debug(`[detect] ${domain} js hits (${js.fetched} chunks): ${js.signals.map(s => s.name).join(', ')}`)
    }
    signals = combine(signals, js.signals).signals
    if (!nuxtVersion && js.nuxtVersion) nuxtVersion = js.nuxtVersion
    confidence = signals.reduce((sum, s) => sum + s.weight, 0)
  }

  // Confirmed Nuxt but no version yet. The hunt walks chunks one at a time and stops at
  // the first hit, so it's bounded by how quickly the version turns up rather than by a
  // fixed fetch budget. Bounded to the ~2% of scans that pass the threshold.
  if (confidence >= CONFIDENCE_THRESHOLD && !nuxtVersion) {
    const hunt = await huntNuxtVersion(html.html, html.finalUrl, {
      profile: html.profile,
      ...(options.deepVersionScan ? {} : { limit: 2 }),
    })
    if (hunt.nuxtVersion) {
      nuxtVersion = hunt.nuxtVersion
      log.debug(`[detect] ${domain} version from entry chunk after ${hunt.fetched} fetch(es): ${nuxtVersion}`)
    }
  }

  const detection: DetectionResult = {
    isNuxt: confidence >= CONFIDENCE_THRESHOLD,
    confidence,
    nuxtVersion,
    signals,
  }

  // A block wall can't fake Nuxt markers, so a passing detection wins over the block
  // signal; the signal is still recorded for visibility. A blocked non-hit means we
  // never saw the real page, so it must not be read as "not Nuxt".
  const outcome: ScanResultOutcome = html.blockSignal && !detection.isNuxt ? 'blocked' : 'ok'
  if (html.blockSignal) {
    log.info(`[detect] ${domain} bot mitigation: ${html.blockSignal} (status=${html.status} profile=${html.profile} nuxt=${detection.isNuxt})`)
  }

  return {
    domain,
    detection,
    outcome,
    blockSignal: html.blockSignal,
    httpStatus: html.status,
    hostingPlatform: html.hosting.platform,
    hostingCdn: html.hosting.cdn,
    finalUrl: html.finalUrl,
    title: html.title,
    description: html.description,
    redirectedTo: null,
    ogImage: html.ogImage,
    error: null,
  }
}

/** The image fields of a scan. Each one can be null on its own: one failure does not block the others. */
export interface CaptureOutcome {
  ogImage: string | null
  screenshotKey: string | null
  ogImageKey: string | null
  nsfwLabel: 'safe' | 'suggestive' | 'nsfw' | null
  nsfwScore: number | null
  nsfwCategories: string | null
  nsfwClassifiedAt: number | null
  vision: VisionResult | null
  /** The Browser egress policy refused the page, so the scan is stored as `blocked`. */
  blocked: boolean
  error: string | null
}

/**
 * Image-capture half of a scan. Validates the og:image, asks the scanner for the screenshot
 * and its classification, and stores the og:image bytes in Blob.
 */
export async function captureForDomain(
  domain: string,
  finalUrl: string,
  candidateOgImage: string | null,
  options: CaptureOptions = {},
): Promise<CaptureOutcome> {
  const ogImage = candidateOgImage ? await validateOgImage(candidateOgImage) : null
  if (candidateOgImage) log.debug(`[capture] ${domain} og:image ${ogImage ? `ok: ${ogImage}` : `rejected (${candidateOgImage})`}`)
  const capture = await remoteCapture(finalUrl, domain, options)
  const failed = capture?.error && !capture.imageKey ? capture.error : null
  if (failed) log.warn(`[capture] ${domain} scanner reported: ${failed}`)
  const nsfw = capture?.nsfw
  return {
    ogImage,
    screenshotKey: capture?.imageKey ?? null,
    ogImageKey: ogImage ? await uploadOgImage(domain, ogImage) : null,
    nsfwLabel: nsfw?.label ?? null,
    nsfwScore: nsfw?.score ?? null,
    nsfwCategories: nsfw ? JSON.stringify(nsfw.categories) : null,
    nsfwClassifiedAt: nsfw && capture ? capture.capturedAt : null,
    vision: capture?.vision ?? null,
    blocked: capture?.blocked === true,
    error: failed ? `screenshot: ${failed}` : null,
  }
}

export interface RecaptureOutcome extends CaptureOutcome {
  finalUrl: string
  title: string | null
  description: string | null
}

/**
 * Refreshes the images of a known hit from its live page. Detection fields stay as they
 * are. The live title and description come back so the caller can store them too.
 */
export async function recaptureImage(domain: string): Promise<RecaptureOutcome> {
  const html = await scanHtml(`https://${domain}/`)
  const captured = await captureForDomain(domain, html.finalUrl, html.ogImage)
  return { ...captured, finalUrl: html.finalUrl, title: html.title, description: html.description }
}
