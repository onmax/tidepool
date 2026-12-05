import { config } from '../config.ts'
import { claimBudget } from '../store.ts'
import type { SiteCategory } from '../categories.ts'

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

/**
 * Takes the screenshot and reads it with the vision model. Returns null when there is none.
 *
 * TODO(V8): the Browser primitive cannot take a screenshot yet, so by default there is no
 * screenshot. A scan then keeps only the og:image, as the source app does with an empty
 * SCANNER_URL. V8 replaces this default with `runBrowser('capture', { url })`, stores the
 * JPEG in Blob under `screenshots/<domain>.jpg`, and returns that key as `imageKey`.
 */
export type Screenshotter = (url: string, domain: string) => Promise<RemoteCaptureResult | null>

let screenshotter: Screenshotter = async () => null

export function setScreenshotter(next: Screenshotter): void {
  screenshotter = next
}

/** Captures `url` unless today's vision budget (`MAX_VISION_PER_DAY`) is spent. */
export async function remoteCapture(url: string, domain: string): Promise<RemoteCaptureResult | null> {
  if (!await claimBudget('vision', config.maxVisionPerDay, 24 * 60 * 60 * 1000, Date.now())) return null
  return screenshotter(url, domain)
}
