import { config } from '../config.ts'
import { claimBudget } from '../store.ts'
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
  error: string | null
}

/** Takes the screenshot and reads it with the vision model. Returns null when there is none. */
export type Screenshotter = (url: string, domain: string) => Promise<RemoteCaptureResult | null>

const VISION_MODEL = process.env.VISION_MODEL || 'google/gemini-3.5-flash-lite'

/**
 * Runs the `capture` Browser Definition, stores the JPEG in Blob as `screenshots/<domain>.jpg`
 * and, when `AI_GATEWAY_API_KEY` is set, reads it with the vision model.
 */
async function browserScreenshot(url: string, domain: string): Promise<RemoteCaptureResult> {
  // Imported here so the pipeline stays importable outside the app, in tests.
  const [{ runBrowser }, { blob }, { analyseImageDetailed, legacyNsfw }] = await Promise.all([
    import('vite-hub/browser'),
    import('vite-hub/blob'),
    import('../vision/vision.ts'),
  ])
  const [browserError, shot] = await runBrowser('capture', { url })
  if (browserError) {
    const cause = browserError.cause instanceof Error ? `: ${browserError.cause.message}` : ''
    return { imageKey: null, imageUrl: null, width: 0, height: 0, bytes: 0, capturedAt: Date.now(), nsfw: null, vision: null, error: `${browserError.message}${cause}` }
  }
  const pathname = `screenshots/${domain.replace(/[^a-z0-9.-]/gi, '_')}.jpg`
  const [[blobError], vision] = await Promise.all([
    blob.put(pathname, shot.image, { contentType: 'image/jpeg' }),
    process.env.AI_GATEWAY_API_KEY
      ? analyseImageDetailed(VISION_MODEL, shot.image, 'image/jpeg', { url, domain, kind: 'screenshot', pageText: shot.pageText }).then(analysis => analysis.result)
      : null,
  ])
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

export function setScreenshotter(next: Screenshotter): void {
  screenshotter = next
}

/** Captures `url` unless today's vision budget (`MAX_VISION_PER_DAY`) is spent. */
export async function remoteCapture(url: string, domain: string): Promise<RemoteCaptureResult | null> {
  if (!await claimBudget('vision', config.maxVisionPerDay, 24 * 60 * 60 * 1000, Date.now())) return null
  return screenshotter(url, domain)
}
