import { RichText } from '@atproto/api'
import { log } from '../log.ts'
import { getAgent, nsfwSelfLabels, thumbSourcesForImage, uploadCardThumb } from './bluesky-client.ts'
import { choosePostImage, type PostImageInput } from './image.ts'
import type { ScanRow } from '../store.ts'
import { buildReplyBody, truncate } from './reply-body.ts'

/** Cap on external embed card title; clients truncate beyond this anyway. */
const CARD_TITLE_MAX = 300
/** Cap on external embed card description. */
const CARD_DESC_MAX = 1000
/** Bluesky post text limit (graphemes; we treat as UTF-16 chars, which is conservative). */
const POST_TEXT_MAX = 300

export interface ReplyTarget {
  postUri: string
  postCid: string
  rootUri: string
  rootCid: string
}

function strongRef(uri: string, cid: string): { uri: string, cid: string } {
  return { uri, cid }
}

/**
 * Posts a reply to a single `ReplyTarget` with the scan result for `domain`, which the
 * requested `redirectedFrom` domain redirects to when it is given. Returns
 * `true` iff the post landed; `false` (with a logged warning) on any failure mode so the
 * caller can decide whether to leave the row pending for a future retry. Bypasses the
 * Bluesky rate-limit gate used by firehose notifications: replies are user-initiated, not
 * spammy, and rate-limiting them would silently swallow user requests.
 */
export async function replyWithScan(
  target: ReplyTarget,
  domain: string,
  scan: ScanRow | null,
  redirectedFrom?: string,
): Promise<boolean> {
  const a = await getAgent()
  if (!a) return false

  const body = buildReplyBody(scan, domain, redirectedFrom)
  const text = truncate(body.text, POST_TEXT_MAX)
  const rt = new RichText({ text })
  await rt.detectFacets(a)

  // The reply path works from the stored row rather than a `ScanOutcome`.
  const image: PostImageInput | null = scan
    ? {
        screenshotKey: scan.screenshot_key,
        ogImageKey: scan.og_image_key,
        ogImage: scan.og_image,
        captureQuality: scan.capture_quality,
      }
    : null
  let thumb: unknown | undefined
  if (scan?.is_nuxt && image) {
    thumb = await uploadCardThumb(
      a,
      thumbSourcesForImage(image, choosePostImage(image, 'screenshot')),
      domain,
    )
  }

  const post: Record<string, unknown> = {
    text: rt.text,
    createdAt: new Date().toISOString(),
    reply: {
      root: strongRef(target.rootUri, target.rootCid),
      parent: strongRef(target.postUri, target.postCid),
    },
    embed: {
      $type: 'app.bsky.embed.external',
      external: {
        uri: body.link,
        title: truncate(body.title, CARD_TITLE_MAX),
        description: truncate(body.description, CARD_DESC_MAX),
        ...(thumb ? { thumb } : {}),
      },
    },
  }
  if (rt.facets) post.facets = rt.facets

  // Labels follow the scan's classification, so a reply carries one even when its card
  // ends up with no thumb.
  const labels = nsfwSelfLabels(scan?.nsfw_label ?? null)
  if (labels) post.labels = labels

  try {
    await a.post(post as Parameters<typeof a.post>[0])
    return true
  }
  catch (err) {
    log.error(`[bluesky-reply] post failed for ${domain} -> ${target.postUri}: ${(err as Error).message}`)
    return false
  }
}

