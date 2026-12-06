import { config } from '../config.ts'
import { log } from '../log.ts'
import { shouldSkipDomain } from '../domains.ts'
import type { ReplyTarget } from '../notify/bluesky-reply.ts'
import {
  claimReply,
  getScan,
  hasReplied,
  markReplySent,
  pendingRepliesForDomain,
  recordReplyRequest,
  releaseReplyClaim,
  type ScanRow,
} from '../store.ts'
import { recordCompletion } from './completion.ts'
import { sendDiscordReply } from './discord.ts'

// Replies go to Bluesky, so the module loads only when external posting is on.
async function blueskyReply(): Promise<typeof import('../notify/bluesky-reply.ts') | null> {
  return config.allowExternalPosting ? import('../notify/bluesky-reply.ts') : null
}

/**
 * Flush every pending reply for `domain`, and for each domain in `via` that redirected to
 * it, using `domain`'s current scan. Runs at the end of both detect and capture so a
 * request that arrived while the scan was in flight gets its reply as soon as the result
 * lands. Each row is claimed before posting, so overlapping flushes send it once.
 * Failures release the claim; a later flush retries it.
 */
export async function flushPendingReplies(domain: string, via: readonly string[] = []): Promise<void> {
  const bluesky = await blueskyReply()
  let scan: ScanRow | null | undefined
  for (const requested of [domain, ...via]) {
    const pending = await pendingRepliesForDomain(requested)
    if (pending.length === 0) continue
    if (scan === undefined) scan = await getScan(domain) ?? null
    for (const row of pending) {
      try {
        if (row.channel === 'discord') {
          await sendDiscordReply({ messageId: row.post_uri, thread: row.post_cid }, requested, domain, scan)
          continue
        }
        if (!bluesky) continue
        if (!(await claimReply(row.post_uri, requested))) continue
        await sendClaimedReply(bluesky, { postUri: row.post_uri, postCid: row.post_cid, rootUri: row.root_uri, rootCid: row.root_cid }, requested, domain, scan)
      }
      catch (err) {
        log.error(`[bluesky-reply] flush failed for ${requested} -> ${row.post_uri}:`, (err as Error).message)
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

/**
 * Replies to a trigger immediately when the stored scan, and the scan of every domain it
 * redirects through, is within `replyFreshnessMs`. Returns true when the reply has been
 * sent, either now or on an earlier delivery.
 */
export async function tryImmediateReply(target: ReplyTarget, domain: string, authorDid: string, now: number): Promise<boolean> {
  const bluesky = await blueskyReply()
  if (!bluesky) return false
  const destination = await freshDestination(domain, now)
  if (!destination) return false
  if (await hasReplied(target.postUri, domain)) return true
  await recordReplyRequest({
    postUri: target.postUri,
    postCid: target.postCid,
    rootUri: target.rootUri,
    rootCid: target.rootCid,
    authorDid,
    domain,
  })
  if (!(await claimReply(target.postUri, domain))) return hasReplied(target.postUri, domain)
  return sendClaimedReply(bluesky, target, domain, destination.domain, destination.scan, ' (cached scan)')
}

async function sendClaimedReply(bluesky: typeof import('../notify/bluesky-reply.ts'), target: ReplyTarget, requested: string, domain: string, scan: ScanRow | null, note = ''): Promise<boolean> {
  let sent = false
  try {
    sent = await bluesky.replyWithScan(target, domain, scan, requested === domain ? undefined : requested)
  }
  catch (err) {
    log.error(`[bluesky-reply] reply to ${target.postUri} for ${requested} failed:`, (err as Error).message)
  }
  if (!sent) {
    await releaseReplyClaim(target.postUri, requested)
    return false
  }
  await recordCompletion(`[bluesky-reply] reply to ${target.postUri} for ${requested}`, () => markReplySent(target.postUri, requested))
  log.success(`[bluesky-reply] replied to ${target.postUri} for ${requested}${note}`)
  return true
}
