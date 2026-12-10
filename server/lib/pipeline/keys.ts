import type { Job, Messages, Topic } from './types.ts'

/**
 * Deterministic per-topic deduplication key. The queue holds it for `DEDUPE_WINDOW`, so a
 * domain earns a fresh scan once a day. Detection keys include the reason, so a
 * reply-triggered scan is not suppressed by that day's firehose scan. Messages that follow a
 * redirect include the redirect chain, so two domains redirecting to the same destination
 * are not collapsed into one delivery. Capture keys include the scan, so the capture of a
 * second scan on one day is not suppressed. A rescan is asked for on purpose, so its handoffs
 * key on the instant (`once`) and a second rescan that day runs too.
 */
export function idempotencyKey<T extends Topic>(topic: T, message: Messages[T], once?: number): string {
  const target = 'via' in message && message.via?.length
    ? [...message.via, message.domain].join('>')
    : message.domain
  const subject = 'messageId' in message
    ? `${message.messageId}:${message.domain}`
    : 'postUri' in message
    ? `${message.postUri}:${message.domain}`
    : 'reason' in message ? `${message.reason}:${target}`
    : 'scannedAt' in message ? `${target}@${message.scannedAt}` : target
  return once === undefined ? `${topic}:${subject}` : `${topic}:${subject}:${once}`
}

/** How long the queue holds an idempotency key, also after its job has run. */
export const DEDUPE_WINDOW = '24h'

/** The job of `message` on the queue of `topic`, keyed by `idempotencyKey`. */
export function job<T extends Topic>(topic: T, message: Messages[T], once?: number): Extract<Job, { topic: T }> {
  // SAFETY: `topic` and `message` come from the same `T`, so the object is the `T` member of `Job`.
  return { topic, message, idempotencyKey: idempotencyKey(topic, message, once) } as Extract<Job, { topic: T }>
}
