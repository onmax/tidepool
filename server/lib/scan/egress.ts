const BLOCKED_CODES = new Set([
  'RUNTIME_FETCH_BLOCKED',
  'RUNTIME_FETCH_REDIRECT_REFUSED',
  'RUNTIME_FETCH_TOO_MANY_REDIRECTS',
  'BROWSER_NETWORK_BLOCKED',
])

/**
 * True when the egress guard refused the URL: `publicFetch` for a private or looping hop,
 * or the Browser `network: 'public'` policy. A blocked URL stays blocked, so callers store
 * the result and never retry it. The guard error can sit in the `cause` of a wrapper.
 */
export function isEgressBlocked(error: unknown): boolean {
  for (let current = error, depth = 0; current instanceof Error && depth < 5; current = current.cause, depth++) {
    if ('code' in current && typeof current.code === 'string' && BLOCKED_CODES.has(current.code)) return true
  }
  return false
}
