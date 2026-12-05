import { timingSafeEqual } from 'node:crypto'

/** Paths that need no token: the submit form, the read APIs, assets, and ViteHub's own routes. */
const PUBLIC = /^\/(api\/(submit|stats|recent|hits)(\/|$)|_nuxt\/|_vitehub\/)/

export function isPublicPath(pathname: string): boolean {
  return PUBLIC.test(pathname)
}

/** True when `presented` equals `token`. An unset or empty token never matches. */
export function isAuthorised(presented: string | null | undefined, token: string | undefined): boolean {
  if (!token || !presented) return false
  const expected = Buffer.from(token)
  const actual = Buffer.from(presented)
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
