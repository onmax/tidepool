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

/**
 * Picks the image a notification should carry: the screenshot, then the og:image. The vision
 * model read both before the capture stored them, so a row without a verdict carries no image.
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
      const [error, file] = await blob.get(key, { maxBytes })
      if (error) throw error
      if (file) return { data: new Uint8Array(await file.arrayBuffer()), type: file.type || 'image/jpeg' }
      log.warn(`[reply] ${context}: ${key} is not in Blob`)
    }
    catch (error) {
      log.warn(`[reply] ${context}: could not read ${key}: ${errorMessage(error)}`)
    }
  }
  return null
}
