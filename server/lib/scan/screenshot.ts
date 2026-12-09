import { blob } from 'vite-hub/blob'
import { useBrowser } from 'vite-hub/browser'
import { config } from '../config.ts'
import { log } from '../log.ts'
import { claimBudget, releaseBudget } from '../store.ts'
import { analyseImageDetailed, type VisionResult } from '../vision/vision.ts'
import { isEgressBlocked } from './egress.ts'

export interface ScreenshotResult {
  /** The Blob key of the JPEG. Null when the capture or the upload failed. */
  imageKey: string | null
  capturedAt: number
  /** The vision model's verdict. A stored screenshot always has one. */
  vision: VisionResult | null
  /** The Browser `network: 'public'` policy refused the page or one of its redirects. */
  blocked?: boolean
  /** The vision model read the screenshot, so the capture spent its vision budget. */
  visionCalled: boolean
  error: string | null
}

/** Takes the screenshot and reads it with the vision model. Returns null when there is none. */
export type Screenshotter = (url: string, domain: string) => Promise<ScreenshotResult | null>

/**
 * Runs the `capture` Browser Definition, reads the JPEG with the vision model, and stores it
 * in Blob as `screenshots/<domain>/<time>.jpg` only when the model gave a verdict. Each capture
 * has its own key, so a slow capture cannot overwrite the image of a newer one. A screenshot that
 * no moderation read is never stored, so it can never be served.
 */
async function browserScreenshot(url: string, domain: string): Promise<ScreenshotResult> {
  const failed = (error: string, visionCalled: boolean, blocked = false): ScreenshotResult => ({ imageKey: null, capturedAt: Date.now(), vision: null, blocked, visionCalled, error })
  const [browserError, shot] = await useBrowser('capture').run({ url })
  if (browserError) {
    const cause = browserError.cause instanceof Error ? `: ${browserError.cause.message}` : ''
    return failed(`${browserError.message}${cause}`, false, isEgressBlocked(browserError))
  }
  const { result: vision } = await analyseImageDetailed(config.visionModel, shot.image, 'image/jpeg', { url, domain, kind: 'screenshot', pageText: shot.pageText })
  if (!vision) return failed('vision: no verdict, screenshot not stored', true)
  const pathname = `screenshots/${blobSegment(domain)}/${Date.now()}.jpg`
  const [blobError] = await blob.put(pathname, shot.image, { contentType: 'image/jpeg' })
  // A verdict without its image is dropped, so the row keeps the image and the verdict of an earlier capture together.
  if (blobError) return failed(`blob: ${blobError.message}`, true)
  return { imageKey: pathname, capturedAt: Date.now(), vision, visionCalled: true, error: null }
}

/** The domain as one Blob path segment. */
export function blobSegment(domain: string): string {
  return domain.replace(/[^a-z0-9.-]/gi, '_')
}

let screenshotter: Screenshotter = browserScreenshot

/** Deletes a screenshot or og:image that no scan row points to. A failure only leaves an orphan, so it is logged. */
export async function deleteImage(key: string): Promise<void> {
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
 * budget. A capture that failed before the vision model read it gives its slots back.
 * Without `AI_GATEWAY_API_KEY` nothing can moderate a screenshot, so none is taken.
 */
export async function captureScreenshot(url: string, domain: string, options: CaptureOptions = {}): Promise<ScreenshotResult | null> {
  if (!config.visionEnabled) return null
  const now = Date.now()
  if (options.submitted && !await claimBudget('vision-submit', config.maxSubmitVisionPerDay, DAY_MS, now)) return null
  const refundSubmit = async (): Promise<void> => {
    if (options.submitted) await releaseBudget('vision-submit', DAY_MS, now)
  }
  if (!await claimBudget('vision', config.maxVisionPerDay, DAY_MS, now)) {
    await refundSubmit()
    return null
  }
  const result = await screenshotter(url, domain)
  if (result && !result.visionCalled) {
    await releaseBudget('vision', DAY_MS, now)
    await refundSubmit()
  }
  return result
}
