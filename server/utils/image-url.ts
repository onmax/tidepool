import type { ImageSources } from '#shared/api'

/**
 * Image sources for a hit, returned to the client so it can render the screenshot or the
 * og:image (and let the user toggle).
 *
 * - `screenshotKey` / `ogImageKey` are Blob pathnames to feed `<NuxtImg provider="vitehub">`.
 *   The vision model read each image before the capture stored it. `nsfwLabel` is its verdict
 *   on the screenshot, and an og:image with an `nsfw` verdict is never stored. Without a verdict
 *   both keys are null: an image that no moderation read is never shown. `suggestive` renders
 *   normally; `nsfw` is blurred with a click-to-reveal control.
 * - `altText` describes the screenshot in one sentence.
 * - `captureQuality` is what the screenshot actually shows (`ok`, `cookie-wall`,
 *   `error-page`, ...).
 *
 * The upstream og:image URL never reaches the browser, so a visitor never loads an image
 * from the scanned site.
 */
export function imageSourcesFor(input: {
  screenshotKey: string | null
  ogImageKey: string | null
  nsfwLabel: ImageSources['nsfwLabel']
  altText: string | null
  captureQuality: string | null
}): ImageSources {
  const moderated = input.nsfwLabel !== null
  return {
    screenshotKey: moderated ? input.screenshotKey : null,
    ogImageKey: moderated ? input.ogImageKey : null,
    nsfwLabel: input.nsfwLabel,
    altText: input.altText,
    captureQuality: input.captureQuality,
  }
}
