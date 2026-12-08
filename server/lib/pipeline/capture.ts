import { log } from '../log.ts'
import { captureForDomain } from '../scan/index.ts'
import { getScan, recordCapture, withTransaction } from '../store.ts'
import { handoff, publishHandoff, publishPendingHandoffs, stageHandoff } from './outbox.ts'
import { flushPendingReplies } from './replies.ts'
import type { Messages, PipelineDeps } from './types.ts'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Captures and persists the image columns for a domain, flushes pending replies (for the
 * domain and every domain in `via` that redirected to it), and publishes a notification
 * message unless the message says `notify: false`. Notification runs after capture so the embeds can use the screenshot as a
 * thumbnail. The notification is written to the outbox in the same transaction as the
 * capture.
 *
 * A redelivery for a scan that already has its capture does not capture again: it flushes
 * the replies and publishes the notification that is still in the outbox.
 */
export async function handleCapture(message: Messages['capture'], deps: PipelineDeps): Promise<void> {
  const clock = deps.now ?? Date.now
  const now = clock()
  const existing = await getScan(message.domain)
  if (existing?.captured_at != null && existing.captured_at >= existing.scanned_at) {
    log.debug(`[capture] ${message.domain} already captured for this scan`)
    await flushPendingReplies(message.domain, message.via)
    // A redelivery can land after UTC midnight, so the previous day's key is checked too.
    const keys = [now, now - DAY_MS].map(at => handoff('notify', { domain: message.domain }, at).idempotencyKey)
    await publishPendingHandoffs(deps.publish, keys, clock())
    return
  }
  const captured = await captureForDomain(message.domain, message.finalUrl, message.candidateOgImage, { submitted: message.submitted === true })
  const notify = await withTransaction(async () => {
    await recordCapture({
      domain: message.domain,
      ogImage: captured.ogImage,
      screenshotKey: captured.screenshotKey,
      ogImageKey: captured.ogImageKey,
      nsfwLabel: captured.nsfwLabel,
      nsfwScore: captured.nsfwScore,
      nsfwCategories: captured.nsfwCategories,
      nsfwClassifiedAt: captured.nsfwClassifiedAt,
      vision: captured.vision,
      error: captured.error,
    })
    const stored = await getScan(message.domain)
    if (!stored || stored.is_nuxt !== 1 || message.notify === false) return null
    const next = handoff('notify', { domain: message.domain }, now)
    await stageHandoff(next, now)
    return next
  })

  await flushPendingReplies(message.domain, message.via)

  if (!notify) return
  log.debug(`[capture] ${message.domain} captured; publishing notifications`)
  await publishHandoff(deps.publish, notify, clock())
}
