import { test, after } from 'node:test'
import assert from 'node:assert/strict'

const { PGlite } = await import('@electric-sql/pglite')
const { createConnectionsRuntime } = await import('vite-hub/connections/server')
const { fakeConnectionsOptions, signIns, OWNER_HANDLE, OWNER_DID, APP_PASSWORD } = await import('../../../test/fake-pds.ts')

const client = new PGlite()
const runtime = createConnectionsRuntime(fakeConnectionsOptions(client))

after(async () => {
  await client.close()
})

const setKey = (key: string) => runtime.setKey({ actor: 'user:test', name: 'bluesky', key })

test('a handle other than BLUESKY_HANDLE fails verify, and no session is kept', async () => {
  process.env.BLUESKY_HANDLE = 'intruder.test'

  await assert.rejects(setKey(APP_PASSWORD), (error: { code?: string }) => error.code === 'CONNECTIONS_KEY_REJECTED')

  assert.deepEqual(signIns, ['intruder.test'])
  assert.equal((await runtime.inspect('bluesky')).account?.id, undefined)
})

test('an unset BLUESKY_HANDLE refuses every key', async () => {
  process.env.BLUESKY_HANDLE = ''
  const before = signIns.length

  await assert.rejects(setKey(APP_PASSWORD), (error: { code?: string }) => error.code === 'CONNECTIONS_INVALID_PROVIDER')

  assert.equal(signIns.length, before)
})

test('a wrong app password for the right handle fails verify', async () => {
  process.env.BLUESKY_HANDLE = OWNER_HANDLE

  await assert.rejects(setKey('wrong-wrong-wrong-wrong'), (error: { code?: string }) => error.code === 'CONNECTIONS_KEY_REJECTED')
})

test('the right handle and app password connect the account', async () => {
  process.env.BLUESKY_HANDLE = OWNER_HANDLE

  const inspection = await setKey(APP_PASSWORD)

  assert.equal(inspection.account?.id, OWNER_DID)
})
