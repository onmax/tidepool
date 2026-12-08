import { config } from '../config.ts'
import { log } from '../log.ts'
import { shouldSkipDomain } from '../domains.ts'
import {
  getScan,
  expirePendingReplies,
  markReplyFailed,
  markReplyIgnored,
  pendingRepliesBefore,
  pendingRepliesForDomain,
  type ReplyRequestRow,
  type ScanRow,
} from '../store.ts'
import { mayReplyTo, sendBlueskyReply } from './bluesky.ts'
import { errorMessage } from '../errors.ts'
import { inTestGuild, sendDiscordReply } from './discord.ts'
import { idempotencyKey } from './keys.ts'
import type { Messages, Publisher } from './types.ts'

/** Failed sends after which a request ends as `failed`. */
export const REPLY_MAX_ATTEMPTS = 5
/** The sweep leaves a younger request to the flush at the end of its scan. */
export const REPLY_SWEEP_MIN_AGE_MS = 10 * 60_000
/** A request that no scan answered in this time ends as `failed`, so a late reply never goes out. */
export const REPLY_MAX_AGE_MS = 2 * 24 * 60 * 60_000
const REPLY_SWEEP_LIMIT = 100

type ReplyOutcome = 'sent' | 'ignored' | 'failed'

/**
 * Answers one pending request with `domain`'s scan. The policy is checked at send time, so a
 * Bluesky author that left the reply list, or a Discord thread outside the current test
 * server, ends the request as `ignored`. A failed send counts an attempt.
 */
async function answer(row: ReplyRequestRow, domain: string, scan: ScanRow | null): Promise<ReplyOutcome> {
  const requested = row.domain
  const allowed = row.channel === 'discord' ? inTestGuild(row.post_cid) : mayReplyTo(row.author_did)
  if (!allowed) {
    await markReplyIgnored(row.post_uri, requested)
    return 'ignored'
  }
  try {
    if (row.channel === 'discord') await sendDiscordReply({ messageId: row.post_uri, thread: row.post_cid }, requested, domain, scan)
    else await sendBlueskyReply({ postUri: row.post_uri, postCid: row.post_cid, rootUri: row.root_uri, rootCid: row.root_cid }, requested, domain, scan)
    return 'sent'
  }
  catch (err) {
    log.error(`[reply] send failed for ${requested} -> ${row.post_uri}:`, errorMessage(err))
    await markReplyFailed(row.post_uri, requested, errorMessage(err), REPLY_MAX_ATTEMPTS)
    return 'failed'
  }
}

/**
 * Flush every pending reply for `domain`, and for each domain in `via` that redirected to
 * it, using `domain`'s current scan. Runs at the end of both detect and capture so a
 * request that arrived while the scan was in flight gets its reply as soon as the result
 * lands. Channels deduplicates each send, so overlapping flushes send a reply once. A failed
 * send stays pending for the next flush or for `sweepPendingReplies`.
 */
export async function flushPendingReplies(domain: string, via: readonly string[] = []): Promise<void> {
  let scan: ScanRow | null | undefined
  for (const requested of [domain, ...via]) {
    const pending = await pendingRepliesForDomain(requested)
    if (pending.length === 0) continue
    if (scan === undefined) scan = await getScan(domain) ?? null
    for (const row of pending) await answer(row, domain, scan)
  }
}

export interface ReplySweepResult {
  sent: number
  ignored: number
  failed: number
  /** Requests with no reply-fresh scan, for which detection was published again. */
  rescanned: number
  /** Requests older than `REPLY_MAX_AGE_MS`, ended as `failed`. */
  expired: number
}

/**
 * Catches requests that no flush will answer. A request older than `REPLY_MAX_AGE_MS` ends
 * as `failed`. A request older than `REPLY_SWEEP_MIN_AGE_MS` is answered when its domain has
 * a reply-fresh scan at the end of its redirect chain. Otherwise its detection is published
 * again, for a request whose first publish failed or whose scan went stale.
 */
export async function sweepPendingReplies(publish: Publisher, now = Date.now()): Promise<ReplySweepResult> {
  const result: ReplySweepResult = { sent: 0, ignored: 0, failed: 0, rescanned: 0, expired: 0 }
  result.expired = await expirePendingReplies(now - REPLY_MAX_AGE_MS)
  const rows = await pendingRepliesBefore(now - REPLY_SWEEP_MIN_AGE_MS, REPLY_SWEEP_LIMIT)
  const rescan = new Set<string>()
  for (const row of rows) {
    const destination = await freshDestination(row.domain, now)
    if (destination) result[await answer(row, destination.domain, destination.scan)]++
    else rescan.add(row.domain)
  }
  for (const domain of rescan) {
    const detect: Messages['detect'] = { domain, reason: 'reply' }
    try {
      await publish.send('detect', detect, { idempotencyKey: idempotencyKey('detect', detect, now) })
      result.rescanned++
    }
    catch (err) {
      log.error(`[reply] could not publish detection for ${domain}:`, errorMessage(err))
    }
  }
  return result
}

export async function freshDestination(domain: string, now: number): Promise<{ domain: string, scan: ScanRow } | null> {
  const seen = new Set<string>()
  let current = domain
  for (;;) {
    const scan = await getScan(current)
    if (!scan || now - scan.scanned_at > config.replyFreshnessMs) return null
    seen.add(current)
    const next = scan.redirected_to
    if (!next || seen.has(next) || shouldSkipDomain(next)) return { domain: current, scan }
    current = next
  }
}
