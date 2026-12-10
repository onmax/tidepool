import * as v from 'valibot'
import { publicFetch } from 'vite-hub/runtime/fetch'
import { readBody } from 'vite-hub/runtime/body'
import type { DetectionSignal } from './detect.ts'
import { subresourceHeaders, type ProfileName } from './fetch-profile.ts'

const FETCH_TIMEOUT_MS = 6_000
const MAX_BYTES = 64 * 1024

export interface ProbeResult {
  signals: DetectionSignal[]
  nuxtVersion: string | null
}

async function tryJson(url: string, profile: ProfileName): Promise<{ status: number, body: string } | null> {
  try {
    const res = await publicFetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      headers: subresourceHeaders(profile, 'application/json,*/*'),
    })
    return { status: res.status, body: await readBody(res, { maxBytes: MAX_BYTES, truncate: true }) }
  } catch {
    return null
  }
}

function looksLikeJson(body: string): Record<string, unknown> | null {
  const trimmed = body.trim()
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null
  try {
    const result = v.safeParse(v.record(v.string(), v.unknown()), JSON.parse(trimmed))
    return result.success ? result.output : null
  } catch {
    return null
  }
}

/**
 * Probes Nuxt-specific static endpoints. Worth running even when the HTML came back as
 * a challenge page: bot walls generally protect document routes, while `/_nuxt/*` is
 * served as a static asset, so these probes frequently identify a Nuxt site we were
 * otherwise refused. `/_nuxt/builds/latest.json` alone clears the detection threshold.
 */
export async function probeNuxtEndpoints(finalUrl: string, profile: ProfileName = 'polite'): Promise<ProbeResult> {
  let origin: string
  try {
    origin = new URL(finalUrl).origin
  } catch {
    return { signals: [], nuxtVersion: null }
  }

  const signals: DetectionSignal[] = []
  let nuxtVersion: string | null = null
  let buildId: string | null = null

  const [latestRes, payloadRes] = await Promise.all([
    tryJson(`${origin}/_nuxt/builds/latest.json`, profile),
    tryJson(new URL('_payload.json', finalUrl.endsWith('/') ? finalUrl : `${finalUrl}/`).toString(), profile),
  ])

  // Nuxt 3 ships `{ id: "<hash>", timestamp: <number> }`. Requiring both fields filters out
  // any other 200 JSON response at this path that might exist on unrelated sites.
  if (latestRes && latestRes.status === 200) {
    const parsed = looksLikeJson(latestRes.body)
    if (parsed && typeof parsed.id === 'string' && typeof parsed.timestamp === 'number') {
      signals.push({ name: 'probe: /_nuxt/builds/latest.json', weight: 6, detail: parsed.id })
      buildId = parsed.id
    }
  }

  // The per-build meta document sometimes carries the generating Nuxt version.
  if (buildId) {
    const metaRes = await tryJson(`${origin}/_nuxt/builds/meta/${buildId}.json`, profile)
    if (metaRes && metaRes.status === 200) {
      const meta = looksLikeJson(metaRes.body)
      if (meta) {
        signals.push({ name: 'probe: /_nuxt/builds/meta', weight: 3 })
        const versions = meta.versions
        const candidate = typeof meta.nuxt === 'string'
          ? meta.nuxt
          : typeof versions === 'object' && versions !== null && 'nuxt' in versions && typeof versions.nuxt === 'string'
            ? versions.nuxt
            : null
        const version = candidate?.match(/^v?(\d+\.\d+\.\d+)$/)?.[1]
        if (version && Number(version.split('.')[0]) >= 2) nuxtVersion = version
      }
    }
  }

  // Nuxt 3's _payload.json starts with the devalue prefix `[[` or `{"data":` / contains `"_errors":`.
  if (payloadRes && payloadRes.status === 200) {
    const trimmed = payloadRes.body.trim()
    if (trimmed.startsWith('[[') || /^\{"data"\s*:/.test(trimmed) || /"_errors"\s*:/.test(trimmed)) {
      signals.push({ name: 'probe: _payload.json', weight: 5 })
    }
  }

  return { signals, nuxtVersion }
}
