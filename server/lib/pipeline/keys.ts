import type { Messages, Topic } from './types.ts'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The instants whose day keys a redelivery at `now` checks: today and yesterday, because a
 * redelivery can land after UTC midnight. ViteHub Queue dedup has no time window, so the
 * keys carry the day.
 */
export function keyDays(now: number): number[] {
  return [now, now - DAY_MS]
}

/**
 * Deterministic per-topic deduplication key. A UTC day bounds how long a duplicate
 * delivery can be suppressed for: the queue's deduplication window is capped at 24
 * hours, and a domain legitimately earns a fresh scan once a day. Detection keys include
 * the reason, so a reply-triggered scan is not suppressed by that day's firehose scan.
 * Messages that follow a redirect include the redirect chain, so two domains redirecting
 * to the same destination are not collapsed into one delivery. Capture keys include the
 * scan, so the capture of a second scan on one day is not suppressed. A rescan is asked for on
 * purpose, so its handoffs key on the instant (`once`) and a second rescan that day runs too.
 */
export function idempotencyKey<T extends Topic>(topic: T, message: Messages[T], now: number, once = false): string {
  const target = 'via' in message && message.via?.length
    ? [...message.via, message.domain].join('>')
    : message.domain
  const subject = 'messageId' in message
    ? `${message.messageId}:${message.domain}`
    : 'postUri' in message
    ? `${message.postUri}:${message.domain}`
    : 'reason' in message ? `${message.reason}:${target}`
    : 'scannedAt' in message ? `${target}@${message.scannedAt}` : target
  return `${topic}:${subject}:${once ? now : new Date(now).toISOString().slice(0, 10)}`
}
