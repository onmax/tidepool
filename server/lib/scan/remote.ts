import { config } from '../config.ts'
import { log } from '../log.ts'
import { claimBudget, releaseBudget } from '../store.ts'
import { isEgressBlocked } from './egress.ts'
import type { SiteCategory } from '#shared/utils/categories'

export type CaptureQuality = 'ok' | 'cookie-wall' | 'bot-challenge' | 'error-page' | 'blank' | 'parked' | 'login-wall' | 'overlay'

/** Structured reading of the captured screenshot, produced by the vision model. */
export interface VisionResult {
  /** AI Gateway model id that produced this result, e.g. 'google/gemini-3.5-flash-lite'. */
  model: string
  safety: 'safe' | 'suggestive' | 'nsfw'
  capture: CaptureQuality
  category: SiteCategory
  /** Plain-text description suitable for image alt text. Max 300 characters. */
  altText: string
}

export interface RemoteCaptureResult {
  imageKey: string | null
  imageUrl: string | null
  width: number
  height: number
  bytes: number
  capturedAt: number
  nsfw: {
    label: 'safe' | 'suggestive' | 'nsfw'
    score: number | null
    categories: Record<string, unknown>
  } | null
  vision?: VisionResult | null
  /** The Browser `network: 'public'` policy refused the page or one of its redirects. */
  blocked?: boolean
  error: string | null
}

/** Takes the screenshot and reads it with the vision model. Returns null when there is none. */
export type Screenshotter = (url: string, domain: string) => Promise<RemoteCaptureResult | null>

/**
 * Runs the `capture` Browser Definition, reads the JPEG with the vision model, and stores it
 * in Blob as `screenshots/<domain>/<time>.jpg` only when the model gave a verdict. Each capture
 * has its own key, so a slow capture cannot overwrite the image of a newer one. A screenshot that
 * no moderation read is never stored, so it can never be served.
 */
async function browserScreenshot(url: string, domain: string): Promise<RemoteCaptureResult> {
  // Imported here so the pipeline stays importable outside the app, in tests.
  const [{ useBrowser }, { blob }, { analyseImageDetailed, legacyNsfw }] = await Promise.all([
    import('vite-hub/browser'),
    import('vite-hub/blob'),
    import('../vision/vision.ts'),
  ])
  const failed = (error: string, blocked = false): RemoteCaptureResult => ({ imageKey: null, imageUrl: null, width: 0, height: 0, bytes: 0, capturedAt: Date.now(), nsfw: null, vision: null, blocked, error })
  const [browserError, shot] = await useBrowser('capture').run({ url })
  if (browserError) {
    const cause = browserError.cause instanceof Error ? `: ${browserError.cause.message}` : ''
    return failed(`${browserError.message}${cause}`, isEgressBlocked(browserError))
  }
  const { result: vision } = await analyseImageDetailed(config.visionModel, shot.image, 'image/jpeg', { url, domain, kind: 'screenshot', pageText: shot.pageText })
  if (!vision) return failed('vision: no verdict, screenshot not stored')
  const pathname = `screenshots/${domain.replace(/[^a-z0-9.-]/gi, '_')}/${Date.now()}.jpg`
  const [blobError] = await blob.put(pathname, shot.image, { contentType: 'image/jpeg' })
  return {
    imageKey: blobError ? null : pathname,
    imageUrl: null,
    width: 1280,
    height: 800,
    bytes: shot.image.byteLength,
    capturedAt: Date.now(),
    nsfw: legacyNsfw(vision),
    vision,
    error: blobError ? `blob: ${blobError.message}` : null,
  }
}

let screenshotter: Screenshotter = browserScreenshot

/** Deletes a screenshot that no scan row points to. A failure only leaves an orphan, so it is logged. */
export async function deleteScreenshot(key: string): Promise<void> {
  const { blob } = await import('vite-hub/blob')
  const [error] = await blob.delete(key)
  if (error) log.warn(`[capture] could not delete ${key}: ${error.message}`)
}

export function setScreenshotter(next: Screenshotter): void {
  screenshotter = next
}

export interface CaptureOptions {
  /** The scan came from the public submit form. */
  submitted?: boolean
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Captures `url` unless today's vision budget (`MAX_VISION_PER_DAY`) is spent. A submitted
 * scan also needs room in `MAX_SUBMIT_VISION_PER_DAY`, so the form cannot use the whole
 * budget. Without `AI_GATEWAY_API_KEY` nothing can moderate a screenshot, so none is taken.
 */
export async function remoteCapture(url: string, domain: string, options: CaptureOptions = {}): Promise<RemoteCaptureResult | null> {
  if (!config.visionEnabled) return null
  const now = Date.now()
  if (options.submitted && !await claimBudget('vision-submit', config.maxSubmitVisionPerDay, DAY_MS, now)) return null
  if (!await claimBudget('vision', config.maxVisionPerDay, DAY_MS, now)) {
    if (options.submitted) await releaseBudget('vision-submit', DAY_MS, now)
    return null
  }
  return screenshotter(url, domain)
}
