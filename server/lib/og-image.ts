import { log } from './log.ts'
import { POLITE_UA } from './scan/fetch-profile.ts'

const OG_FETCH_TIMEOUT_MS = 10_000
const OG_MAX_BYTES = 20 * 1024 * 1024

/** Strips a domain to filesystem-safe characters. */
function safeName(domain: string): string {
  return domain.replace(/[^a-z0-9.-]/gi, '_')
}

function extensionFromMime(type: string): string {
  switch (type.split(';')[0]!.trim().toLowerCase()) {
    case 'image/png': return 'png'
    case 'image/webp': return 'webp'
    case 'image/gif': return 'gif'
    case 'image/avif': return 'avif'
    case 'image/svg+xml': return 'svg'
    default: return 'jpg'
  }
}

/**
 * Fetches an upstream og:image and stores the bytes in Blob as `og-images/<domain>.<ext>`.
 * The fetch is bounded, and images over 20 MB are skipped. Best effort: returns null on any
 * failure, and the page renders whichever image source is left.
 */
export async function uploadOgImage(domain: string, ogImageUrl: string): Promise<string | null> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), OG_FETCH_TIMEOUT_MS)
  try {
    const res = await fetch(ogImageUrl, {
      redirect: 'follow',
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
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.byteLength > OG_MAX_BYTES) {
      log.warn(`[blob] og:image ${ogImageUrl} is ${bytes.byteLength} bytes; skipping`)
      return null
    }
    // Imported here so the pipeline stays importable outside the app, in tests.
    const { blob } = await import('vite-hub/blob')
    const [error, stored] = await blob.put(`og-images/${safeName(domain)}.${extensionFromMime(type)}`, bytes, { contentType: type })
    if (error) throw error
    return stored.pathname
  }
  catch (err) {
    log.warn(`[blob] og:image fetch/upload failed for ${domain}: ${(err as Error).message}`)
    return null
  }
  finally {
    clearTimeout(timer)
  }
}
