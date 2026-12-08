import { config } from '../config.ts'
import { canonicalDomain, normaliseUrl, shouldSkipDomain } from '../domains.ts'
import { replyOnDiscord } from '../notify/discord-reply.ts'
import { getScan, hasReplied, markReplySent, recordReplyRequest, type ScanRow } from '../store.ts'
import { idempotencyKey } from './keys.ts'
import { freshDestination } from './replies.ts'
import type { Messages, PipelineDeps, Publisher } from './types.ts'

/** The part of a Discord `mention` event that the handler reads. */
export interface DiscordMention {
  id: string
  thread: string
  text: string
  author: { id: string, isBot: boolean }
}

/** The first scannable domain in a message, or null. One mention queues one scan. */
export function firstScanDomain(text: string): string | null {
  for (const raw of text.match(/https?:\/\/[^\s<>]+/g) ?? []) {
    const url = normaliseUrl(raw)
    if (!url || shouldSkipDomain(url.hostname) || shouldSkipDomain(url.registrable)) continue
    return canonicalDomain(url.hostname)
  }
  return null
}

/** Chat SDK thread IDs read `discord:<guild>:<channel>[:<thread>]`. */
export function inTestGuild(thread: string): boolean {
  return !!config.discord.guildId && thread.split(':')[1] === config.discord.guildId
}

/**
 * The `mention` handler of the Discord Channel. Only a human message in the test server with
 * a link queues a scan. Channels runs it once per message ID.
 */
export async function onDiscordMention(mention: DiscordMention, publish: Publisher): Promise<void> {
  if (mention.author.isBot || !inTestGuild(mention.thread)) return
  const domain = firstScanDomain(mention.text)
  if (!domain) return
  const message: Messages['reply'] = { via: 'discord', messageId: mention.id, thread: mention.thread, authorId: mention.author.id, domain }
  await publish.send('reply', message, { idempotencyKey: idempotencyKey('reply', message, Date.now()) })
}

/** Answers from a fresh scan, or records the request and queues a scan whose end flushes it. */
export async function handleDiscordReply(message: Extract<Messages['reply'], { via: 'discord' }>, deps: PipelineDeps): Promise<void> {
  const { domain, messageId, thread } = message
  if (!inTestGuild(thread) || await hasReplied(messageId, domain)) return
  const now = deps.now?.() ?? Date.now()
  await recordReplyRequest({ channel: 'discord', postUri: messageId, postCid: thread, rootUri: '', rootCid: '', authorDid: message.authorId, domain })
  const destination = await freshDestination(domain, now)
  if (destination) return sendDiscordReply({ messageId, thread }, domain, destination.domain, destination.scan)
  const detect: Messages['detect'] = { domain, reason: 'reply' }
  await deps.publish.send('detect', detect, { idempotencyKey: idempotencyKey('detect', detect, now) })
}

/** Sends one reply and marks it sent. A failure throws, and the request stays pending. */
export async function sendDiscordReply(target: { messageId: string, thread: string }, requested: string, domain: string, scan: ScanRow | null): Promise<void> {
  await replyOnDiscord(target, domain, scan ?? await getScan(domain) ?? null, requested === domain ? undefined : requested)
  await markReplySent(target.messageId, requested)
}
