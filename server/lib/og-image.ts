import { publicFetch } from 'vite-hub/runtime/fetch'
import { readCappedBody } from './capped-body.ts'
import { log } from './log.ts'
import { errorMessage } from './errors.ts'
import { POLITE_UA } from './scan/fetch-profile.ts'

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
 * Fetches an upstream og:image and stores the bytes in Blob as `og-images/<domain>.<ext>`.
 * The fetch is bounded, and images over 20 MB are skipped. Best effort: returns null on any
 * failure, and the page renders whichever image source is left.
 */
export async function uploadOgImage(domain: string, ogImageUrl: string): Promise<string | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OG_FETCH_TIMEOUT_MS)
  try {
    const res = await publicFetch(ogImageUrl, {
      signal: controller.signal,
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
    // Imported here so the pipeline stays importable outside the app, in tests.
    const { blob } = await import('vite-hub/blob')
    const extension = EXTENSIONS.get(type.replace(/;.*/s, '').trim().toLowerCase()) ?? 'jpg'
    const filename = domain.replace(/[^a-z0-9.-]/gi, '_')
    const [error, stored] = await blob.put(`og-images/${filename}.${extension}`, bytes, { contentType: type })
    if (error) throw error
    return stored.pathname
  }
  catch (err) {
    log.warn(`[blob] og:image fetch/upload failed for ${domain}: ${errorMessage(err)}`)
    return null
  }
  finally {
    clearTimeout(timer)
  }
}
