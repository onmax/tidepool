import { PGlite } from '@electric-sql/pglite'
import { drizzle } from 'drizzle-orm/pglite'
import * as v from 'valibot'
import { createDatabaseConnectionStore, type ConnectionsRuntimeOptions } from 'vite-hub/connections/server'
import definition from '../connections/bluesky.ts'

export const OWNER_HANDLE = 'owner.test'
export const OWNER_DID = 'did:plc:owner'
export const APP_PASSWORD = 'abcd-efgh-ijkl-mnop'

/** The sign-in names that a fake PDS has seen. */
export const signIns: string[] = []

/** A PDS that knows one account, for tests. */
export const fakePds: typeof fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  if (!url.endsWith('/xrpc/com.atproto.server.createSession')) return new Response('not found', { status: 404 })
  const body = v.parse(v.object({ identifier: v.string(), password: v.string() }), JSON.parse(String(init?.body ?? (input instanceof Request ? await input.clone().text() : '{}'))))
  signIns.push(body.identifier)
  if (body.identifier !== OWNER_HANDLE || body.password !== APP_PASSWORD) {
    return Response.json({ error: 'AuthenticationRequired', message: 'Invalid identifier or password' }, { status: 401 })
  }
  return Response.json({ did: OWNER_DID, handle: OWNER_HANDLE, accessJwt: 'access', refreshJwt: 'refresh', active: true })
}

/** The options for the app's own Bluesky Connection on an in-memory Database and the fake PDS. */
export function fakeConnectionsOptions(client: PGlite): ConnectionsRuntimeOptions {
  return {
    definitions: { bluesky: async () => ({ default: definition }) },
    store: createDatabaseConnectionStore({ db: drizzle({ client }), encryptionKeys: [new Uint8Array(32).fill(3)] }),
    fetch: fakePds,
  }
}
