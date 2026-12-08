import { useChannel } from 'vite-hub/channels/server'
import { readCappedBody } from '../capped-body.ts'
import { log } from '../log.ts'
import { errorMessage } from '../errors.ts'
import type { ScanRow } from '../store.ts'
import { blobUrl, choosePostImage, type PostImageInput } from './image.ts'
import { buildReplyBody, truncate } from './reply-body.ts'

const CARD_TITLE_MAX = 300
const CARD_DESC_MAX = 1000
const POST_TEXT_MAX = 300
const THUMB_MAX_BYTES = 1_000_000
const THUMB_TIMEOUT_MS = 10_000

export interface ReplyTarget {
  postUri: string
  postCid: string
  rootUri: string
  rootCid: string
}

/**
 * Fetches each image URL in order and returns the first that is a usable image under the
 * 1 MB card limit. `undefined` means the card goes out without a thumb.
 */
async function fetchThumb(urls: string[], context: string): Promise<Blob | undefined> {
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(THUMB_TIMEOUT_MS), redirect: 'follow' })
      if (!res.ok) {
        log.warn(`[bluesky] thumb fetch returned ${res.status} for ${context}`)
        continue
      }
      const data = await readCappedBody(res, THUMB_MAX_BYTES)
      if (!data) {
        log.warn(`[bluesky] thumb for ${context} is over ${THUMB_MAX_BYTES} bytes; trying the next source`)
        continue
      }
      return new Blob([data], { type: res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg' })
    }
    catch (err) {
      log.warn(`[bluesky] thumb fetch failed for ${context}: ${errorMessage(err)}`)
    }
  }
  return undefined
}

/**
 * The thumb URLs for the image a reply carries: the screenshot when it is the chosen image,
 * then the Blob copy of the og:image, then the upstream og:image.
 */
function thumbUrls(input: PostImageInput): string[] {
  const source = choosePostImage(input, 'screenshot')
  if (source === 'none') return []
  const urls = [
    source === 'screenshot' && input.screenshotKey ? blobUrl(input.screenshotKey) : null,
    input.ogImageKey ? blobUrl(input.ogImageKey) : null,
    input.ogImage,
  ]
  return urls.filter((url): url is string => !!url)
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
  const input: PostImageInput | null = scan
    ? { screenshotKey: scan.screenshot_key, ogImageKey: scan.og_image_key, ogImage: scan.og_image, captureQuality: scan.capture_quality }
    : null
  const thumb = scan?.is_nuxt && input ? await fetchThumb(thumbUrls(input), domain) : undefined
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
