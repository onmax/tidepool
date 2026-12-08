import { useChannel } from 'vite-hub/channels/server'
import type { ScanRow } from '../store.ts'
import { readPostImage } from './image.ts'
import { buildReplyBody, truncate } from './reply-body.ts'

const CARD_TITLE_MAX = 300
const CARD_DESC_MAX = 1000
const POST_TEXT_MAX = 300
/** Bluesky refuses a card thumb over 1 MB. */
const THUMB_MAX_BYTES = 1_000_000

export interface ReplyTarget {
  postUri: string
  postCid: string
  rootUri: string
  rootCid: string
}

/** The self label that hides a post from people who have not opted into adult content. */
function selfLabels(label: ScanRow['nsfw_label'] | null): Array<'porn' | 'sexual'> | undefined {
  if (label === 'nsfw') return ['porn']
  if (label === 'suggestive') return ['sexual']
  return undefined
}

/**
 * Replies to one mention with the scan result for `domain`, which the requested
 * `redirectedFrom` domain redirects to when it is given. The idempotency key makes a second
 * send for the same mention and domain a no-op, so a retry never posts twice. A failure throws.
 */
export async function replyOnBluesky(target: ReplyTarget, requested: string, domain: string, scan: ScanRow | null): Promise<void> {
  const body = buildReplyBody(scan, domain, requested === domain ? undefined : requested)
  const image = scan?.is_nuxt
    ? await readPostImage({ screenshotKey: scan.screenshot_key, ogImageKey: scan.og_image_key, ogImage: scan.og_image, captureQuality: scan.capture_quality, nsfwLabel: scan.nsfw_label }, THUMB_MAX_BYTES, domain)
    : null
  const thumb = image ? new Blob([image.data], { type: image.type }) : undefined
  const labels = selfLabels(scan?.nsfw_label ?? null)
  const [error] = await useChannel('bluesky').send({
    text: truncate(body.text, POST_TEXT_MAX),
    card: {
      uri: body.link,
      title: truncate(body.title, CARD_TITLE_MAX),
      description: truncate(body.description, CARD_DESC_MAX),
      ...(thumb ? { thumb } : {}),
    },
    ...(labels ? { labels } : {}),
    reply: { root: { uri: target.rootUri, cid: target.rootCid }, parent: { uri: target.postUri, cid: target.postCid } },
  }, { idempotencyKey: `reply:${target.postUri}:${requested}` })
  if (error) throw error
}
