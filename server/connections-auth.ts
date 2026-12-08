import { isOwner } from './lib/access.ts'

/**
 * Who may manage Connections in production (`vitehub connections set-key --url`, `inspect`, `activity`):
 * the owner, with ACCESS_TOKEN as a bearer or as the `access_token` cookie
 * (`--cookie access_token=...` or VITEHUB_CONNECTIONS_COOKIE). Anyone else gets 403.
 */
export default function connectionsActor(request: Request): string | undefined {
  return isOwner(request) ? 'user:owner' : undefined
}
