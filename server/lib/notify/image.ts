import { publicFetch } from 'vite-hub/runtime/fetch'
import { readCappedBody } from '../capped-body.ts'
import { errorMessage } from '../errors.ts'
import { log } from '../log.ts'

/** Image a notification can carry: our capture, the site's og:image, or nothing. */
export type PostImageSource = 'screenshot' | 'og-image' | 'none'

export interface PostImageInput {
  screenshotKey: string | null
  ogImageKey: string | null
  /** Upstream og:image URL, used when the Blob copy never landed. */
  ogImage: string | null
  /** The vision model's `capture` verdict on the screenshot: `ok` when it shows the
   *  page, a wall or failure state otherwise. `null` means the row predates the verdict. */
  captureQuality: string | null
  /** The moderation verdict on the screenshot. Null means no moderation read it. */
  nsfwLabel: string | null
}

/** The bytes and content type of the image that a reply attaches. */
export interface PostImage {
  data: Uint8Array<ArrayBuffer>
  type: string
}

const UPSTREAM_TIMEOUT_MS = 10_000

type BlobReader = (key: string, maxBytes: number) => Promise<Blob | null>

/** Reads a Blob object after `head` shows that it is at most `maxBytes`, because `get` reads all of it into memory. */
async function readFromBlob(key: string, maxBytes: number): Promise<Blob | null> {
  // Imported here so the pipeline stays importable outside the app, in tests.
  const { blob } = await import('vite-hub/blob')
  const [headError, object] = await blob.head(key)
  if (headError) throw headError
  if (!object) return null
  if (object.size === undefined || object.size > maxBytes) throw new Error(`its size (${object.size ?? 'unknown'}) is over ${maxBytes} bytes`)
  const [error, file] = await blob.get(key)
  if (error) throw error
  return file
}

let readBlob: BlobReader = readFromBlob

/** Replaces the Blob read, for tests. */
export function setBlobReader(next: BlobReader): void {
  readBlob = next
}

/**
 * Picks the image a notification should carry: the screenshot, then the og:image. A
 * screenshot is posted only when moderation read it and it shows the page, so the post can
 * go out without an image. The reply marks an `nsfw` one as a spoiler or a self-label.
 */
export function choosePostImage(input: PostImageInput): PostImageSource {
  // A capture that the vision model judged as anything but `ok` names a wall or a failure
  // (cookie wall, bot challenge, error page, blank, parked, login wall, overlay), so the
  // screenshot isn't a usable view of the site.
  const usableScreenshot = Boolean(input.screenshotKey) && input.nsfwLabel !== null && (input.captureQuality === null || input.captureQuality === 'ok')
  if (usableScreenshot) return 'screenshot'
  return input.ogImageKey || input.ogImage ? 'og-image' : 'none'
}

/**
 * Reads the image a reply carries, at most `maxBytes`: the screenshot when it is the chosen
 * image, then the Blob copy of the og:image, then the site's own og:image URL. Null when no
 * source gives one, and the reply goes out without an image.
 */
export async function readPostImage(input: PostImageInput, maxBytes: number, context: string): Promise<PostImage | null> {
  const source = choosePostImage(input)
  if (source === 'none') return null
  const keys = [source === 'screenshot' ? input.screenshotKey : null, input.ogImageKey]
  for (const key of keys) {
    if (!key) continue
    try {
      const file = await readBlob(key, maxBytes)
      if (!file) log.warn(`[reply] ${context}: ${key} is not in Blob`)
      else if (file.size > maxBytes) log.warn(`[reply] ${context}: ${key} is over ${maxBytes} bytes; trying the next source`)
      else return { data: new Uint8Array(await file.arrayBuffer()), type: file.type || 'image/jpeg' }
    }
    catch (error) {
      log.warn(`[reply] ${context}: could not read ${key}: ${errorMessage(error)}`)
    }
  }
  return input.ogImage ? fetchUpstream(input.ogImage, maxBytes, context) : null
}

async function fetchUpstream(url: string, maxBytes: number, context: string): Promise<PostImage | null> {
  try {
    const res = await publicFetch(url, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) })
    if (!res.ok) {
      log.warn(`[reply] ${context}: og:image returned ${res.status}`)
      return null
    }
    const data = await readCappedBody(res, maxBytes)
    if (!data) {
      log.warn(`[reply] ${context}: og:image is over ${maxBytes} bytes`)
      return null
    }
    return { data, type: res.headers.get('content-type')?.split(';')[0]?.trim() || 'image/jpeg' }
  }
  catch (error) {
    log.warn(`[reply] ${context}: og:image fetch failed: ${errorMessage(error)}`)
    return null
  }
}
