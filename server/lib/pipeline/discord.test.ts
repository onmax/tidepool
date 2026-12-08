import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'

process.env.DISCORD_TEST_GUILD_ID = 'guild-1'
process.env.BLOB_PUBLIC_URL = 'https://blob.test'

const { createTestDb } = await import('../../../test/test-db.ts')
const store = await import('../store.ts')
const { createChannel, defineChannel } = await import('vite-hub/channels')
const { setChannelRuntimeRegistry } = await import('vite-hub/channels/server')
const { handleReply } = await import('./index.ts')
const { flushPendingReplies } = await import('./replies.ts')
const { onDiscordMention, firstScanDomain } = await import('./discord.ts')
type Db = import('../db/client.ts').Db
type Publisher = import('./index.ts').Publisher
type Messages = import('./index.ts').Messages

let db: Db
before(async () => {
  db = await createTestDb()
  store.setDb(db)
})
after(async () => {
  setChannelRuntimeRegistry(undefined)
  await db.close()
})

function recordingPublisher() {
  const sent: Array<{ topic: string, message: unknown, key?: string }> = []
  const publisher: Publisher = { async send(topic, message, options) { sent.push({ topic, message, key: options?.idempotencyKey }) } }
  return { publisher, sent }
}

const mention = (text: string, over: { id?: string, thread?: string, isBot?: boolean } = {}) => ({
  id: over.id ?? 'm1',
  thread: over.thread ?? 'discord:guild-1:chan-1',
  text,
  author: { id: 'user-1', isBot: over.isBot ?? false },
})

/** A fake Discord Channel that records what the adapter would post. */
function fakeDiscord() {
  const posted: Array<{ message: unknown, options: unknown }> = []
  const channel = defineChannel({
    adapter: { kind: 'discord', send: (message: unknown, options: unknown) => { posted.push({ message, options }); return { id: String(posted.length) } } },
  })
  setChannelRuntimeRegistry({ discord: async () => channel })
  return posted
}

async function seedScan(domain: string, over: { nsfw?: boolean, scannedAt?: number } = {}): Promise<void> {
  await db.query(`
    INSERT INTO scans (domain, scanned_at, is_nuxt, nuxt_version, confidence, signals, final_url, title, outcome, http_status, nsfw_label, screenshot_key)
    VALUES ($1, $2, 1, '4.3.0', 15, '[]', $3, $1, 'ok', 200, $4, 'shots/x.jpg')
  `, [domain, over.scannedAt ?? Date.now(), `https://${domain}/`, over.nsfw ? 'nsfw' : 'safe'])
}

test('a Discord mention with a link queues one scan', async () => {
  const { publisher, sent } = recordingPublisher()
  await onDiscordMention(mention('look at <https://one-site.com/page> and https://two-site.com'), publisher)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.topic, 'reply')
  assert.deepEqual(sent[0]!.message, { via: 'discord', messageId: 'm1', thread: 'discord:guild-1:chan-1', authorId: 'user-1', domain: 'one-site.com' })
})

test('a mention without a link, from a bot, or outside the test server queues nothing', async () => {
  const { publisher, sent } = recordingPublisher()
  await onDiscordMention(mention('hello there'), publisher)
  await onDiscordMention(mention('https://one-site.com', { isBot: true }), publisher)
  await onDiscordMention(mention('https://one-site.com', { thread: 'discord:other-guild:chan-1' }), publisher)
  await onDiscordMention(mention('https://one-site.com', { thread: 'discord:@me:dm-1' }), publisher)
  assert.deepEqual(sent, [])
  assert.equal(firstScanDomain('see localhost:3000 and https://localhost/x'), null)
})

test('a duplicate delivery of one mention runs the handler once', async () => {
  const { publisher, sent } = recordingPublisher()
  const channel = createChannel('discord', defineChannel({
    adapter: { kind: 'fake' },
    on: { mention: event => onDiscordMention(event.data as ReturnType<typeof mention>, publisher) },
  }))
  const event = { name: 'mention', id: 'dup-1', data: mention('https://dup-site.com', { id: 'dup-1' }) }
  const first = await channel.receive(event)
  const second = await channel.receive(event)
  assert.equal(first[0], undefined)
  assert.equal(second[1]?.status, 'duplicate')
  assert.equal(sent.length, 1)
})

test('a reply from a fresh scan posts once, and a redelivery posts nothing more', async () => {
  const posted = fakeDiscord()
  const { publisher, sent } = recordingPublisher()
  await seedScan('fresh.example')
  const message: Messages['reply'] = { via: 'discord', messageId: 'm-fresh', thread: 'discord:guild-1:chan-1', authorId: 'user-1', domain: 'fresh.example' }
  await handleReply(message, { publish: publisher })
  await handleReply(message, { publish: publisher })
  await handleReply(message, { publish: publisher })
  assert.equal(posted.length, 1)
  assert.deepEqual((posted[0]!.message as { markdown: string }).markdown.split('\n')[0], 'fresh.example is built with Nuxt v4.3.0.')
  assert.equal((posted[0]!.options as { recipient: string }).recipient, 'discord:guild-1:chan-1')
  assert.equal(sent.length, 0)
  assert.equal(await store.hasReplied('m-fresh', 'fresh.example'), true)
})

test('without a fresh scan the request waits for the scan, then the flush replies', async () => {
  const posted = fakeDiscord()
  const { publisher, sent } = recordingPublisher()
  const message: Messages['reply'] = { via: 'discord', messageId: 'm-wait', thread: 'discord:guild-1:chan-2', authorId: 'user-1', domain: 'wait.example' }
  await handleReply(message, { publish: publisher })
  assert.equal(posted.length, 0)
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0]!.message, { domain: 'wait.example', reason: 'reply' })
  await seedScan('wait.example')
  await flushPendingReplies('wait.example')
  await flushPendingReplies('wait.example')
  assert.equal(posted.length, 1)
  assert.equal(await store.hasReplied('m-wait', 'wait.example'), true)
})

test('an NSFW screenshot goes as a SPOILER attachment and the link is not unfurled', async () => {
  const posted = fakeDiscord()
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } })) as typeof fetch
  try {
    const { publisher } = recordingPublisher()
    await seedScan('adult.example', { nsfw: true })
    await handleReply({ via: 'discord', messageId: 'm-nsfw', thread: 'discord:guild-1:chan-1', authorId: 'user-1', domain: 'adult.example' }, { publish: publisher })
  }
  finally { globalThis.fetch = realFetch }
  const message = posted[0]!.message as { markdown: string, files: Array<{ filename: string }> }
  assert.equal(message.files[0]!.filename, 'SPOILER_adult.example.jpg')
  assert.match(message.markdown, /\n<https:\/\/.+\/hits\/adult\.example>$/)
})

test('a pending request from a server that is no longer the test server is ignored at send time', async () => {
  const posted = fakeDiscord()
  await seedScan('moved.example')
  await store.recordReplyRequest({ channel: 'discord', postUri: 'm-moved', postCid: 'discord:old-guild:chan-1', rootUri: '', rootCid: '', authorDid: 'user-1', domain: 'moved.example' })
  await flushPendingReplies('moved.example')
  assert.equal(posted.length, 0)
  const row = await db.one<{ status: string }>('SELECT status FROM reply_requests WHERE post_uri = $1', ['m-moved'])
  assert.equal(row?.status, 'ignored')
})
