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
