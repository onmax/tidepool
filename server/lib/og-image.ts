import { blob } from 'vite-hub/blob'
import { readBody } from 'vite-hub/runtime/body'
import { publicFetch } from 'vite-hub/runtime/fetch'
import { config } from './config.ts'
import { log } from './log.ts'
import { errorMessage } from './errors.ts'
import { POLITE_UA } from './scan/fetch-profile.ts'
import { blobSegment, claimVision } from './scan/screenshot.ts'
import { analyseImageDetailed } from './vision/vision.ts'

const OG_FETCH_TIMEOUT_MS = 10_000
const OG_MAX_BYTES = 20 * 1024 * 1024

const EXTENSIONS = new Map([
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
  ['image/avif', 'avif'],
  ['image/svg+xml', 'svg'],
])

/**
 * Fetches an upstream og:image, has the vision model read it, and stores the bytes in Blob as
 * `og-images/<domain>/<time>.<ext>`. Each capture has its own key, as a screenshot does. The
 * read counts against the vision budget like a screenshot. An image without a verdict, or with
 * an `nsfw` one, is not stored, so no page or reply shows an og:image that moderation did not
 * pass. The fetch is bounded, and images over 20 MB are skipped. Best effort: returns null on
 * any failure, and the page renders whichever image source is left.
 */
export async function storeOgImage(domain: string, ogImageUrl: string, submitted: boolean): Promise<string | null> {
  try {
    const res = await publicFetch(ogImageUrl, {
      signal: AbortSignal.timeout(OG_FETCH_TIMEOUT_MS),
      headers: { 'user-agent': POLITE_UA },
    })
    if (!res.ok) {
      log.warn(`[blob] og:image ${ogImageUrl} returned ${res.status}`)
      return null
    }
    const type = res.headers.get('content-type')?.replace(/;.*/s, '').trim().toLowerCase()
    if (!type?.startsWith('image/')) {
      log.warn(`[blob] og:image ${ogImageUrl} has non-image content-type ${type}`)
      return null
    }
    const bytes = await readBody(res, { maxBytes: OG_MAX_BYTES, as: 'bytes' })
    await claimVision(submitted)
    const { result } = await analyseImageDetailed(config.visionModel, bytes, type, { url: ogImageUrl, domain, kind: 'og-image' })
    if (!result || result.safety === 'nsfw') {
      log.info(`[blob] og:image of ${domain} not stored: ${result ? 'nsfw' : 'no verdict'}`)
      return null
    }
    const [error, stored] = await blob.put(`og-images/${blobSegment(domain)}/${Date.now()}.${EXTENSIONS.get(type) ?? 'jpg'}`, bytes, { contentType: type })
    if (error) throw error
    return stored.pathname
  }
  catch (err) {
    log.warn(`[blob] og:image fetch/upload failed for ${domain}: ${errorMessage(err)}`)
    return null
  }
}
