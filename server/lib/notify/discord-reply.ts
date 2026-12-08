import { useChannel } from 'vite-hub/channels/server'
import { readCappedBody } from '../capped-body.ts'
import { log } from '../log.ts'
import type { ScanRow } from '../store.ts'
import { choosePostImage, postImageUrl } from './image.ts'
import { errorMessage } from '../errors.ts'
import { buildReplyBody } from './reply-body.ts'

const IMAGE_FETCH_TIMEOUT_MS = 10_000
/** Discord refuses attachments over 10 MB. */
const IMAGE_MAX_BYTES = 8 * 1024 * 1024

async function fetchImage(url: string): Promise<{ data: ArrayBuffer, type: string } | null> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(IMAGE_FETCH_TIMEOUT_MS), redirect: 'follow' })
    if (!res.ok) return null
    const data = await readCappedBody(res, IMAGE_MAX_BYTES)
    if (!data) {
      log.warn(`[discord] image ${url} is over ${IMAGE_MAX_BYTES} bytes; skipping`)
      return null
    }
    return { data: data.buffer, type: res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg' }
  }
  catch (error) {
    log.warn(`[discord] image fetch failed for ${url}: ${errorMessage(error)}`)
    return null
  }
}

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
  const input = { screenshotKey: scan.screenshot_key, ogImageKey: scan.og_image_key, ogImage: scan.og_image, captureQuality: scan.capture_quality }
  const url = postImageUrl(input, choosePostImage(input, 'screenshot'))
  const image = url ? await fetchImage(url) : null
  if (!image) return null
  return { data: image.data, filename: `SPOILER_${domain}.${image.type === 'image/png' ? 'png' : 'jpg'}`, mimeType: image.type }
}
