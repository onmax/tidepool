import { timingSafeEqual } from 'node:crypto'
import { config } from './config.ts'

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
