/** The last page `/api/hits` serves. Higher pages get this page. */
export const HITS_MAX_PAGE = 1000

const VERSION_RE = /^\d{1,4}\.\d{1,4}\.\d{1,6}$/

/** A whole page number from 1 to `HITS_MAX_PAGE`. Anything else gives page 1. */
export function parseHitsPage(raw: unknown): number {
  const page = Number(raw)
  if (!Number.isInteger(page) || page < 1) return 1
  return Math.min(page, HITS_MAX_PAGE)
}

/** A version filter: `x.y.z` as the scanner stores it, or `unknown`. Anything else means no filter. */
export function parseHitsVersion(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  return raw === 'unknown' || VERSION_RE.test(raw) ? raw : null
}

/** What the CDN keeps a cacheable read API response for. */
export const CDN_CACHE = 'public, max-age=0, s-maxage=30, stale-while-revalidate=300'

/**
 * Whether a `/api/hits` query names only parameters the handler reads, each in the form the
 * handler uses it. `parsed` holds those forms; an empty value means no filter. A query with
 * a search term or an invented value is not canonical, so it cannot mint cache entries.
 */
export function isCanonicalHitsQuery(raw: Record<string, unknown>, parsed: Record<string, string | null>): boolean {
  return Object.entries(raw).every(([key, value]) => Object.hasOwn(parsed, key) && value === (parsed[key] ?? ''))
}
