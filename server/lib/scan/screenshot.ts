import { blob } from 'vite-hub/blob'
import { useBrowser } from 'vite-hub/browser'
import { config } from '../config.ts'
import { log } from '../log.ts'
import { claimBudget, releaseBudget } from '../store.ts'
import { analyseImageDetailed, type VisionResult } from '../vision/vision.ts'
import { isEgressBlocked } from './egress.ts'

export interface ScreenshotResult {
  /** The Blob key of the JPEG. Null when the Browser egress policy refused the page. */
  imageKey: string | null
  capturedAt: number
  /** The vision model's verdict. A stored screenshot always has one. */
  vision: VisionResult | null
  /** The Browser `network: 'public'` policy refused the page or one of its redirects. */
  blocked: boolean
  error: string | null
}

/** The domain as one Blob path segment. */
export function blobSegment(domain: string): string {
  return domain.replace(/[^a-z0-9.-]/gi, '_')
}

/** Deletes a screenshot or og:image that no scan row points to. A failure only leaves an orphan, so it is logged. */
export async function deleteImage(key: string): Promise<void> {
  const [error] = await blob.delete(key)
  if (error) log.warn(`[capture] could not delete ${key}: ${error.message}`)
}

export interface CaptureOptions {
  /** The scan came from the public submit form. */
  submitted?: boolean
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Counts one vision call against today's budget (`MAX_VISION_PER_DAY`). A submitted scan also
 * needs room in `MAX_SUBMIT_VISION_PER_DAY`, so the form cannot use the whole budget. Throws when
 * the budget is spent. Returns a function that gives the claim back, for a call that did not run.
 */
export async function claimVision(submitted: boolean): Promise<() => Promise<void>> {
  const now = Date.now()
  if (submitted && !await claimBudget('vision-submit', config.maxSubmitVisionPerDay, DAY_MS, now)) {
    throw new Error('vision: the submit share of today\'s budget is spent')
  }
  if (!await claimBudget('vision', config.maxVisionPerDay, DAY_MS, now)) {
    if (submitted) await releaseBudget('vision-submit', DAY_MS, now)
    throw new Error('vision: today\'s budget is spent')
  }
  return async () => {
    await releaseBudget('vision', DAY_MS, now)
    if (submitted) await releaseBudget('vision-submit', DAY_MS, now)
  }
}

/**
 * Runs the `capture` Browser Definition, reads the JPEG with the vision model, and stores it
 * in Blob as `screenshots/<domain>/<time>.jpg` only when the model gave a verdict. Each capture
 * has its own key, so a slow capture cannot overwrite the image of a newer one. A screenshot that
 * no moderation read is never stored, so it can never be served.
 *
 * Without `AI_GATEWAY_API_KEY` nothing can moderate a screenshot, so none is taken. A page that
 * the egress policy refused is a final outcome. Every other failure throws, so the Queue tries
 * again: a spent vision budget, a Browser error, a missing verdict or a failed upload.
 */
export async function captureScreenshot(url: string, domain: string, options: CaptureOptions = {}): Promise<ScreenshotResult | null> {
  if (!config.visionEnabled) return null
  const release = await claimVision(options.submitted === true)
  const [browserError, shot] = await useBrowser('capture').run({ url })
  if (browserError) {
    await release()
    const message = browserError.cause instanceof Error ? `${browserError.message}: ${browserError.cause.message}` : browserError.message
    if (isEgressBlocked(browserError)) return { imageKey: null, capturedAt: Date.now(), vision: null, blocked: true, error: message }
    throw new Error(`browser: ${message}`, { cause: browserError })
  }
  const { result: vision } = await analyseImageDetailed(config.visionModel, shot.image, 'image/jpeg', { url, domain, kind: 'screenshot', pageText: shot.pageText })
  if (!vision) throw new Error('vision: no verdict, screenshot not stored')
  const imageKey = `screenshots/${blobSegment(domain)}/${Date.now()}.jpg`
  const [blobError] = await blob.put(imageKey, shot.image, { contentType: 'image/jpeg' })
  if (blobError) throw blobError
  return { imageKey, capturedAt: Date.now(), vision, blocked: false, error: null }
}
