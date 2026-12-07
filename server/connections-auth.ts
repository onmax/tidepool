import { isAuthorised } from './lib/access.ts'

/**
 * Who may manage Connections in production (`vitehub connections set-key --url`, `inspect`, `activity`):
 * the owner, with ACCESS_TOKEN as a bearer or as the `access_token` cookie
 * (`--cookie access_token=...` or VITEHUB_CONNECTIONS_COOKIE). Anyone else gets 403.
 */
export default function connectionsActor(request: Request): string | undefined {
  const bearer = request.headers.get('authorization')?.replace(/^Bearer /, '')
  const cookie = request.headers.get('cookie')?.match(/(?:^|;\s*)access_token=([^;]+)/)?.[1]
  return isAuthorised(bearer ?? cookie, process.env.ACCESS_TOKEN?.trim()) ? 'user:owner' : undefined
}
