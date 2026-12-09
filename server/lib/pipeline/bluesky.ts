import { config } from '../config.ts'
import { domainsFromUrls, shouldSkipDomain } from '../domains.ts'
import { log } from '../log.ts'
import { replyOnBluesky } from '../notify/bluesky-reply.ts'
import { getScan, hasReplied, markReplySent, recordReplyRequest, type ScanRow } from '../store.ts'
import { idempotencyKey } from './keys.ts'
import { freshDestination } from './replies.ts'
import type { Messages, PipelineDeps, Publisher } from './types.ts'

/** The part of a Bluesky `mention` event that the handler reads. */
export interface BlueskyMentionData {
  uri: string
  cid: string
  author: { did: string }
  links: string[]
  reply: { root: { uri: string, cid: string } }
}

/** Replies go only to the DIDs in `BLUESKY_REPLY_ALLOW_DIDS`. */
export function mayReplyTo(did: string): boolean {
  return config.bluesky.replyAllowDids.includes(did)
}

/**
 * The `mention` handler of the Bluesky Channel. Every mention with a link is recorded, so
 * the rows show who asked. Only an allow-listed author queues a reply. Any other author's row
 * is stored as `ignored`, so it is never answered, even if the author joins the list later. Channels runs it once
 * per post, however many times the firehose and the Schedule both deliver it.
 */
export async function onBlueskyMention(mention: BlueskyMentionData, publish: Publisher): Promise<void> {
  for (const domain of domainsFromUrls(mention.links)) {
    const message: Messages['reply'] = {
      channel: 'bluesky',
      postUri: mention.uri,
      postCid: mention.cid,
      rootUri: mention.reply.root.uri,
      rootCid: mention.reply.root.cid,
      authorDid: mention.author.did,
      domain,
    }
    if (!mayReplyTo(mention.author.did)) {
      await recordReplyRequest(message, 'ignored')
      log.info(`[bluesky] recorded a mention of ${domain} from ${mention.author.did}; not on the reply list`)
      continue
    }
    await recordReplyRequest(message)
    await publish.send('reply', message, { idempotencyKey: idempotencyKey('reply', message, Date.now()) })
  }
}

/** Records the request, then answers from a fresh scan, or queues a scan whose end flushes it. */
export async function handleBlueskyReply(message: Extract<Messages['reply'], { channel: 'bluesky' }>, deps: PipelineDeps): Promise<void> {
  const { domain, postUri } = message
  if (!mayReplyTo(message.authorDid) || await hasReplied(postUri, domain)) return
  await recordReplyRequest(message)
  const now = deps.now?.() ?? Date.now()
  const destination = await freshDestination(domain, now)
  if (destination) return sendBlueskyReply(message, domain, destination.domain, destination.scan)
  if (shouldSkipDomain(domain)) return
  const detect: Messages['detect'] = { domain, reason: 'reply' }
  await deps.publish.send('detect', detect, { idempotencyKey: idempotencyKey('detect', detect, now) })
}

/** Sends one reply and marks it sent. A failure throws, and the request stays pending. */
export async function sendBlueskyReply(target: Parameters<typeof replyOnBluesky>[0], requested: string, domain: string, scan: ScanRow | null): Promise<void> {
  await replyOnBluesky(target, requested, domain, scan ?? await getScan(domain) ?? null)
  await markReplySent(target.postUri, requested)
}
