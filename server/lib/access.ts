import { timingSafeEqual } from 'node:crypto'
import { config } from './config.ts'

/** The read APIs, which anyone can call. `/api/vitehub/` holds the Vercel Queue and Cron callbacks, and ViteHub checks its own callers there. */
const PUBLIC_API = /^\/api\/(stats|recent|hits|vitehub)(\/|$)/

/**
 * Pages, assets, the read APIs, Blob images, the submit form and ViteHub's own routes need no token.
 * ViteHub checks its own callers, such as the Console key of the CLI and the operations. The token
 * guards every other `/api/` route.
 */
export function isPublicPath(pathname: string): boolean {
  return PUBLIC_API.test(pathname) || (pathname !== '/api' && !pathname.startsWith('/api/'))
}

/** True when `presented` equals `token`. An unset or empty token never matches. */
export function isAuthorised(presented: string | null | undefined, token: string | undefined): boolean {
  if (!token || !presented) return false
  const expected = Buffer.from(token)
  const actual = Buffer.from(presented)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

/** True when the request carries `ACCESS_TOKEN` as a bearer token or as the `access_token` cookie. */
export function isOwner(request: Request): boolean {
  const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '')
  const cookie = request.headers.get('cookie')?.match(/(?:^|;\s*)access_token=([^;]+)/)?.[1]
  return isAuthorised(bearer ?? cookie, config.accessToken)
}
