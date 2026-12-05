import { createError, defineEventHandler, getCookie, getRequestURL } from 'nuxt/server'
import { isAuthorised, isPublicPath } from '../lib/access.ts'

export default defineEventHandler((event) => {
  if (isPublicPath(getRequestURL(event).pathname)) return
  const bearer = event.req.headers.get('authorization')?.replace(/^Bearer /, '')
  if (isAuthorised(bearer ?? getCookie(event, 'access_token'), process.env.ACCESS_TOKEN?.trim())) return
  throw createError({ status: 401, statusText: 'Unauthorized' })
})
