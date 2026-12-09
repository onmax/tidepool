import { blob } from 'vite-hub/blob'
import { publicFetch } from 'vite-hub/runtime/fetch'
import { readCappedBody } from './capped-body.ts'
import { log } from './log.ts'
import { errorMessage } from './errors.ts'
import { POLITE_UA } from './scan/fetch-profile.ts'
import { blobSegment } from './scan/screenshot.ts'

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
 * Fetches an upstream og:image and stores the bytes in Blob as `og-images/<domain>/<time>.<ext>`.
 * Each capture has its own key, as a screenshot does. The fetch is bounded, and images over
 * 20 MB are skipped. Best effort: returns null on any failure, and the page renders whichever
 * image source is left.
 */
export async function uploadOgImage(domain: string, ogImageUrl: string): Promise<string | null> {
  try {
    const res = await publicFetch(ogImageUrl, {
      signal: AbortSignal.timeout(OG_FETCH_TIMEOUT_MS),
      headers: { 'user-agent': POLITE_UA },
    })
    if (!res.ok) {
      log.warn(`[blob] og:image ${ogImageUrl} returned ${res.status}`)
      return null
    }
    const type = res.headers.get('content-type')
    if (!type || !/^image\//i.test(type)) {
      log.warn(`[blob] og:image ${ogImageUrl} has non-image content-type ${type}`)
      return null
    }
    const bytes = await readCappedBody(res, OG_MAX_BYTES)
    if (!bytes) {
      log.warn(`[blob] og:image ${ogImageUrl} is over ${OG_MAX_BYTES} bytes; skipping`)
      return null
    }
    const extension = EXTENSIONS.get(type.replace(/;.*/s, '').trim().toLowerCase()) ?? 'jpg'
    const [error, stored] = await blob.put(`og-images/${blobSegment(domain)}/${Date.now()}.${extension}`, bytes, { contentType: type })
    if (error) throw error
    return stored.pathname
  }
  catch (err) {
    log.warn(`[blob] og:image fetch/upload failed for ${domain}: ${errorMessage(err)}`)
    return null
  }
}
