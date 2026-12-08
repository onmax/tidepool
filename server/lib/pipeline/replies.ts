import { config } from '../config.ts'
import { log } from '../log.ts'
import { shouldSkipDomain } from '../domains.ts'
import { getScan, pendingRepliesForDomain, type ScanRow } from '../store.ts'
import { mayReplyTo, sendBlueskyReply } from './bluesky.ts'
import { errorMessage } from '../errors.ts'
import { sendDiscordReply } from './discord.ts'

/**
 * Flush every pending reply for `domain`, and for each domain in `via` that redirected to
 * it, using `domain`'s current scan. Runs at the end of both detect and capture so a
 * request that arrived while the scan was in flight gets its reply as soon as the result
 * lands. A Bluesky row whose author is not on the reply list stays pending and is never
 * answered. Channels deduplicates each send, so overlapping flushes send a reply once.
 * Failures are logged; a later flush retries them.
 */
export async function flushPendingReplies(domain: string, via: readonly string[] = []): Promise<void> {
  let scan: ScanRow | null | undefined
  for (const requested of [domain, ...via]) {
    const pending = await pendingRepliesForDomain(requested)
    if (pending.length === 0) continue
    if (scan === undefined) scan = await getScan(domain) ?? null
    for (const row of pending) {
      try {
        if (row.channel === 'discord') {
          await sendDiscordReply({ messageId: row.post_uri, thread: row.post_cid }, requested, domain, scan)
        }
        else if (mayReplyTo(row.author_did)) {
          await sendBlueskyReply({ postUri: row.post_uri, postCid: row.post_cid, rootUri: row.root_uri, rootCid: row.root_cid }, requested, domain, scan)
        }
      }
      catch (err) {
        log.error(`[reply] flush failed for ${requested} -> ${row.post_uri}:`, errorMessage(err))
      }
    }
  }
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
