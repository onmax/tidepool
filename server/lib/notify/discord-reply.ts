import { useChannel } from 'vite-hub/channels/server'
import type { ScanRow } from '../store.ts'
import { readPostImage } from './image.ts'
import { buildReplyBody } from './reply-body.ts'

/** Discord refuses attachments over 10 MB. */
const IMAGE_MAX_BYTES = 8 * 1024 * 1024

/**
 * Sends the scan result into the thread that asked for it. An NSFW screenshot goes as an
 * attached file named `SPOILER_*`, because Discord hides only attachments, never a linked
 * image. The idempotency key makes a repeated send of the same mention a no-op.
 */
export async function replyOnDiscord(target: { thread: string, messageId: string }, domain: string, scan: ScanRow | null, redirectedFrom?: string): Promise<void> {
  const body = buildReplyBody(scan, domain, redirectedFrom)
  const spoiler = scan?.nsfw_label === 'nsfw' ? await spoilerFile(scan, domain) : null
  // <...> keeps Discord from unfurling the link, so a hidden image stays hidden.
  const markdown = spoiler ? `${body.text}\n<${body.link}>` : `${body.text}\n${body.link}`
  const [error] = await useChannel('discord').send(
    spoiler ? { markdown, files: [spoiler] } : { markdown },
    { recipient: target.thread, idempotencyKey: `scan:${target.messageId}:${domain}` },
  )
  if (error) throw error
}

async function spoilerFile(scan: ScanRow, domain: string): Promise<{ data: ArrayBuffer, filename: string, mimeType: string } | null> {
  const image = await readPostImage({ screenshotKey: scan.screenshot_key, ogImageKey: scan.og_image_key, ogImage: scan.og_image, captureQuality: scan.capture_quality, nsfwLabel: scan.nsfw_label }, IMAGE_MAX_BYTES, domain)
  if (!image) return null
  return { data: image.data.buffer, filename: `SPOILER_${domain}.${image.type === 'image/png' ? 'png' : 'jpg'}`, mimeType: image.type }
}
