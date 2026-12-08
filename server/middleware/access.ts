import { createError, defineEventHandler, getRequestURL } from 'nuxt/server'
import { isOwner, isPublicPath } from '../lib/access.ts'

export default defineEventHandler((event) => {
  // Pages, read APIs and Blob images are public, so none of them is meant to be indexed.
  event.res.headers.set('x-robots-tag', 'noindex')
  if (isPublicPath(getRequestURL(event).pathname) || isOwner(event.req)) return
  throw createError({ status: 401, statusText: 'Unauthorized' })
})
