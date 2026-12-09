import { errorMessage } from '../errors.ts'
import { log } from '../log.ts'
import { captureForDomain, type CaptureOutcome } from '../scan/index.ts'
import { deleteImage } from '../scan/screenshot.ts'
import { getScan, recordCapture, withTransaction } from '../store.ts'
import { handoff, publishHandoff, publishPendingHandoffs, stageHandoff } from './outbox.ts'
import { flushPendingReplies } from './replies.ts'
import type { Messages, PipelineDeps } from './types.ts'

/**
 * Captures and persists the image columns for the scan named by `scannedAt`, flushes pending
 * replies (for the domain and every domain in `via` that redirected to it), and publishes a
 * notification unless the message says `notify: false`. Notification runs after capture so the
 * embeds can use the screenshot as a thumbnail. The notification is written to the outbox in
 * the same transaction as the capture.
 *
 * A redelivery for a scan that already has its capture does not capture again: it flushes
 * the replies and publishes the notification that is still in the outbox. A capture for a
 * scan that a newer detection replaced stores nothing and deletes its images.
 *
 * A failure that a retry could fix throws, and the scan stays due its capture. On the last
 * attempt the failure is stored as the final outcome, and the scan keeps its earlier images.
 */
export async function handleCapture(message: Messages['capture'], deps: PipelineDeps): Promise<void> {
  const clock = deps.now ?? Date.now
  const now = clock()
  const existing = await getScan(message.domain)
  if (existing?.scanned_at !== message.scannedAt) {
    log.info(`[capture] ${message.domain} was scanned again; the newer scan has its own capture`)
    return
  }
  if (!message.recapture && existing.captured_at != null && existing.captured_at >= existing.scanned_at) {
    log.debug(`[capture] ${message.domain} already captured for this scan`)
    await flushPendingReplies(message.domain, message.via)
    await publishPendingHandoffs(deps.publish, [handoff('notify', { domain: message.domain }).idempotencyKey], clock())
    return
  }
  let captured: CaptureOutcome
  try {
    captured = await captureForDomain(message.domain, message.finalUrl, message.candidateOgImage, { submitted: message.submitted === true })
  }
  catch (error) {
    if (!deps.lastAttempt) throw error
    log.warn(`[capture] ${message.domain} failed on its last attempt: ${errorMessage(error)}`)
    captured = { ogImage: existing.og_image, screenshotKey: null, ogImageKey: null, nsfwLabel: null, nsfwClassifiedAt: null, vision: null, blocked: false, error: `screenshot: ${errorMessage(error)}` }
  }
  const { replaced, notify } = await withTransaction(async () => {
    const replaced = await recordCapture({
      domain: message.domain,
      scannedAt: message.scannedAt,
      ogImage: captured.ogImage,
      screenshotKey: captured.screenshotKey,
      ogImageKey: captured.ogImageKey,
      nsfwLabel: captured.nsfwLabel,
      nsfwClassifiedAt: captured.nsfwClassifiedAt,
      vision: captured.vision,
      blocked: captured.blocked,
      error: captured.error,
    })
    if (!replaced || captured.blocked || !existing.is_nuxt || message.notify === false) return { replaced, notify: null }
    const next = handoff('notify', { domain: message.domain })
    await stageHandoff(next, now)
    return { replaced, notify: next }
  })
  // Each capture has its own keys, so the keys that no row points to now are the ones this
  // capture replaced, or its own when a newer scan kept its images.
  const orphans = replaced ?? [captured.screenshotKey, captured.ogImageKey].filter(key => key !== null)
  await Promise.all(orphans.map(deleteImage))
  if (!replaced) {
    log.info(`[capture] ${message.domain} was scanned again during the capture; the newer scan keeps its images`)
    return
  }

  await flushPendingReplies(message.domain, message.via)

  if (!notify) return
  log.debug(`[capture] ${message.domain} captured; publishing notifications`)
  await publishHandoff(deps.publish, notify, clock())
}
