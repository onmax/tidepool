import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

process.env.BLUESKY_HANDLE = 'owner.test'
process.env.BLUESKY_REPLY_ALLOW_DIDS = 'did:plc:friend'

const { createTestDb } = await import('../../../test/test-db.ts')
const store = await import('../store.ts')
const { config } = await import('../config.ts')
const { createChannel, defineChannel } = await import('vite-hub/channels')
const { bluesky } = await import('vite-hub/channels/adapters')
const { setChannelRuntimeRegistry } = await import('vite-hub/channels/server')
const { PGlite } = await import('@electric-sql/pglite')
const { getConnectionsRuntime, setConnectionsRuntimeConfig } = await import('vite-hub/connections/server')
const { fakeConnectionsOptions, APP_PASSWORD, OWNER_DID } = await import('../../../test/fake-pds.ts')
const { onBlueskyMention } = await import('./bluesky.ts')
const { flushPendingReplies } = await import('./replies.ts')
type Db = import('../db/client.ts').Db
type Publisher = import('./index.ts').Publisher

const FRIEND = 'did:plc:friend'
const STRANGER = 'did:plc:stranger'

let db: Db
const pds = new PGlite()

before(async () => {
  db = await createTestDb()
  store.setDb(db)
  setConnectionsRuntimeConfig(fakeConnectionsOptions(pds))
  await getConnectionsRuntime().setKey({ actor: 'user:test', name: 'bluesky', key: APP_PASSWORD })
})

after(async () => {
  setChannelRuntimeRegistry(undefined)
  setConnectionsRuntimeConfig(undefined)
  await pds.close()
  await db.close()
})

function recordingPublisher() {
  const sent: Array<{ topic: string, message: unknown, key?: string }> = []
  const publisher: Publisher = { async send(topic, message, options) { sent.push({ topic, message, key: options?.idempotencyKey }) } }
  return { publisher, sent }
}

/** The post event that Jetstream gives for a post that mentions the app's account and links a site. */
function mentionPost(author: string, rkey: string, link: string) {
  return {
    did: author,
    kind: 'commit' as const,
    commit: {
      operation: 'create',
      collection: 'app.bsky.feed.post',
      rkey,
      cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm',
      record: {
        $type: 'app.bsky.feed.post',
        text: `@owner.test ${link}`,
        facets: [
          { index: { byteStart: 0, byteEnd: 11 }, features: [{ $type: 'app.bsky.richtext.facet#mention', did: OWNER_DID }] },
          { index: { byteStart: 12, byteEnd: 12 + link.length }, features: [{ $type: 'app.bsky.richtext.facet#link', uri: link }] },
        ],
        createdAt: new Date().toISOString(),
      },
    },
  }
}

/** The app's Bluesky Channel with its real adapter, and a recording publisher behind the handler. */
function appChannel(publisher: Publisher) {
  const definition = defineChannel({
    adapter: bluesky({ connection: 'bluesky', replyTo: { dids: () => config.bluesky.replyAllowDids } }),
    on: { mention: event => onBlueskyMention(event.data, publisher) },
  })
  setChannelRuntimeRegistry({ bluesky: async () => definition })
  return createChannel('bluesky', definition)
}

test('a mention from an allow-listed DID queues one reply', async () => {
  const { publisher, sent } = recordingPublisher()
  const channel = appChannel(publisher)

  const [error, outcome] = await channel.receive(mentionPost(FRIEND, 'friend1', 'https://friend-site.com/'))

  assert.equal(error, undefined)
  assert.equal(outcome?.status, 'handled')
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.topic, 'reply')
  assert.match(sent[0]!.key!, /^reply:at:\/\/did:plc:friend\/app\.bsky\.feed\.post\/friend1:friend-site\.com:/)
})

test('a mention from another DID is recorded and gets no reply', async () => {
  const { publisher, sent } = recordingPublisher()
  const channel = appChannel(publisher)

  const [error] = await channel.receive(mentionPost(STRANGER, 'stranger1', 'https://stranger-site.com/'))

  assert.equal(error, undefined)
  assert.deepEqual(sent, [])
  const rows = await db.query<{ author_id: string, replied_at: number | null, status: string }>(
    'SELECT author_id, replied_at, status FROM reply_requests WHERE domain = $1',
    ['stranger-site.com'],
  )
  assert.deepEqual(rows, [{ author_id: STRANGER, replied_at: null, status: 'ignored' }])
  assert.deepEqual(await store.pendingRepliesForDomain('stranger-site.com'), [])
})

test('a duplicate delivery of one mention runs the handler once', async () => {
  const { publisher, sent } = recordingPublisher()
  const channel = appChannel(publisher)
  const event = mentionPost(FRIEND, 'friend-dup', 'https://dup-site.com/')

  const [, first] = await channel.receive(event)
  const [, second] = await channel.receive(event)

  assert.equal(first?.status, 'handled')
  assert.equal(second?.status, 'duplicate')
  assert.equal(sent.length, 1)
})

test('the adapter refuses a reply to a DID that is not on the list', async () => {
  const { publisher } = recordingPublisher()
  const channel = appChannel(publisher)
  const post = { uri: `at://${STRANGER}/app.bsky.feed.post/x`, cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm' }

  const [error] = await channel.send({ text: 'hello', reply: { root: post, parent: post } })

  assert.equal(error?.code, 'CHANNEL_SEND_FAILED')
  assert.equal((error?.cause as { code?: string } | undefined)?.code, 'BLUESKY_REPLY_NOT_ALLOWED')
})

test('the flush never answers a request from a DID that is not on the list', async () => {
  let posted = 0
  const fake = defineChannel({ adapter: { kind: 'bluesky', send: () => { posted++; return { id: 'x' } } } })
  setChannelRuntimeRegistry({ bluesky: async () => fake })
  await db.query(`
    INSERT INTO scans (domain, scanned_at, is_nuxt, nuxt_version, confidence, signals, final_url, title, outcome, http_status)
    VALUES ('flush-site.com', $1, true, '4.3.0', 15, '[]', 'https://flush-site.com/', 'flush-site.com', 'ok', 200)
  `, [Date.now()])
  const root = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm'
  for (const [author, rkey] of [[STRANGER, 'flush-stranger'], [FRIEND, 'flush-friend']] as const) {
    const uri = `at://${author}/app.bsky.feed.post/${rkey}`
    await store.recordReplyRequest({ channel: 'bluesky', postUri: uri, postCid: root, rootUri: uri, rootCid: root, authorDid: author, domain: 'flush-site.com' })
  }

  await flushPendingReplies('flush-site.com')

  assert.equal(posted, 1)
  assert.equal(await store.hasReplied(`at://${FRIEND}/app.bsky.feed.post/flush-friend`, 'flush-site.com'), true)
  assert.equal(await store.hasReplied(`at://${STRANGER}/app.bsky.feed.post/flush-stranger`, 'flush-site.com'), false)
})
