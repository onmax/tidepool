import { timingSafeEqual } from 'node:crypto'

/** The read APIs, which anyone can call. `/api/vitehub/` holds the Vercel Queue and Cron callbacks, and ViteHub checks its own callers there. */
const PUBLIC_API = /^\/api\/(stats|recent|hits|vitehub)(\/|$)/

/**
 * Pages, assets, the read APIs, Blob images and ViteHub's own routes need no token. ViteHub checks its
 * own callers, such as the Console key of the CLI and the operations. The token guards `/api/_proof/*`,
 * every other `/api/` route and the submit form.
 *
 * The submit form stays behind the token until the Forms rate limit holds on Workers
 * (vite-hub/vitehub#6372). Once that PR is merged and the app runs on it, drop the
 * `/_vitehub/forms/` check so that the public can submit.
 */
export function isPublicPath(pathname: string): boolean {
  if (PUBLIC_API.test(pathname)) return true
  if (pathname === '/api' || pathname.startsWith('/api/')) return false
  return !pathname.startsWith('/_vitehub/forms/')
}

/** True when `presented` equals `token`. An unset or empty token never matches. */
export function isAuthorised(presented: string | null | undefined, token: string | undefined): boolean {
  if (!token || !presented) return false
  const expected = Buffer.from(token)
  const actual = Buffer.from(presented)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
