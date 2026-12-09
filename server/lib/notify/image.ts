import { blob } from 'vite-hub/blob'
import { errorMessage } from '../errors.ts'
import { log } from '../log.ts'

/** Image a notification can carry: our capture, the Blob copy of the site's og:image, or nothing. */
export type PostImageSource = 'screenshot' | 'og-image' | 'none'

export interface PostImageInput {
  screenshotKey: string | null
  ogImageKey: string | null
  /** The vision model's `capture` verdict on the screenshot: `ok` when it shows the
   *  page, a wall or failure state otherwise. */
  captureQuality: string | null
  /** The moderation verdict of the capture that stored both images. Null means no moderation read them. */
  nsfwLabel: string | null
}

/** The bytes and content type of the image that a reply attaches. */
export interface PostImage {
  data: Uint8Array<ArrayBuffer>
  type: string
}

type BlobReader = (key: string, maxBytes: number) => Promise<Blob | null>

/** Reads a Blob object after `head` shows that it is at most `maxBytes`, because `get` reads all of it into memory. */
async function readFromBlob(key: string, maxBytes: number): Promise<Blob | null> {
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
 * Picks the image a notification should carry: the screenshot, then the og:image. Both come
 * from the capture that the vision model read, so a row without a verdict carries no image.
 * A screenshot is posted only when it shows the page. The reply marks an `nsfw` image as a
 * spoiler or a self-label.
 */
export function choosePostImage(input: PostImageInput): PostImageSource {
  if (input.nsfwLabel === null) return 'none'
  // A capture that the vision model judged as anything but `ok` names a wall or a failure
  // (cookie wall, bot challenge, error page, blank, parked, login wall, overlay), so the
  // screenshot isn't a usable view of the site.
  if (input.screenshotKey && (input.captureQuality === null || input.captureQuality === 'ok')) return 'screenshot'
  return input.ogImageKey ? 'og-image' : 'none'
}

/**
 * Reads the image a reply carries, at most `maxBytes`, from Blob: the screenshot when it is the
 * chosen image, then the og:image. Null when no source gives one, and the reply goes out
 * without an image. The app never fetches an upstream image for a reply.
 */
export async function readPostImage(input: PostImageInput, maxBytes: number, context: string): Promise<PostImage | null> {
  const source = choosePostImage(input)
  if (source === 'none') return null
  const keys = [source === 'screenshot' ? input.screenshotKey : null, input.ogImageKey]
  for (const key of keys) {
    if (!key) continue
    try {
      const file = await readBlob(key, maxBytes)
      if (file) return { data: new Uint8Array(await file.arrayBuffer()), type: file.type || 'image/jpeg' }
      log.warn(`[reply] ${context}: ${key} is not in Blob`)
    }
    catch (error) {
      log.warn(`[reply] ${context}: could not read ${key}: ${errorMessage(error)}`)
    }
  }
  return null
}
