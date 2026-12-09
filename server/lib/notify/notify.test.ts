import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'

const { defineChannel } = await import('vite-hub/channels')
const { setChannelRuntimeRegistry } = await import('vite-hub/channels/server')
const { replyOnBluesky } = await import('./bluesky-reply.ts')
const { blob } = await import('vite-hub/blob')
const { setupViteHubTest } = await import('vite-hub/test')
const { choosePostImage } = await import('./image.ts')
type ScanRow = import('../store.ts').ScanRow
type PostImageInput = import('./image.ts').PostImageInput

const BSKY_CID = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm'

interface Sent {
  message: { text: string, card: { uri: string, thumb?: Blob }, labels?: string[], reply: { root: { uri: string }, parent: { uri: string } } }
  options: { idempotencyKey?: string }
}

const hub = setupViteHubTest()
const realFetch = globalThis.fetch
let sent: Sent[]

/** Stores an image whose bytes all equal `fill`, so a thumb shows which key it came from. */
async function putImage(key: string, fill: number, size = 11): Promise<void> {
  const [error] = await blob.put(key, new Uint8Array(size).fill(fill), { contentType: 'image/jpeg' })
  if (error) throw error
}

/** The fill byte of the thumb of the first sent reply, or undefined without a thumb. */
async function thumbFill(): Promise<number | undefined> {
  const thumb = sent[0]!.message.card.thumb
  return thumb ? new Uint8Array(await thumb.arrayBuffer())[0] : undefined
}

beforeEach(async () => {
  const uri = `at://did:plc:alice/app.bsky.feed.post/${++mentions}`
  TARGET = { postUri: uri, postCid: BSKY_CID, rootUri: uri, rootCid: BSKY_CID }
  sent = []
  await hub.reset()
  await putImage(SCREENSHOT_KEY, SCREENSHOT_FILL)
  await putImage(OG_KEY, OG_FILL)
  setChannelRuntimeRegistry({
    bluesky: async () => defineChannel({
      adapter: { kind: 'bluesky', send: (message: Sent['message'], options: Sent['options']) => { sent.push({ message, options }); return { id: String(sent.length) } } },
    }),
  })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    throw new Error(`a reply fetched ${url}`)
  }) as typeof fetch
})

after(() => {
  setChannelRuntimeRegistry(undefined)
  globalThis.fetch = realFetch
})

const SCREENSHOT_KEY = 'shots/example.com.jpg'
const OG_KEY = 'og/example.com.png'
const OG_UPSTREAM = 'https://example.com/og.png'
const SCREENSHOT_FILL = 1
const OG_FILL = 2

const BASE_ROW: ScanRow = {
  domain: 'example.com',
  scanned_at: 1_800_000_000_000,
  is_nuxt: true,
  nuxt_version: '4.3.0',
  confidence: 15,
  signals: '[]',
  final_url: 'https://example.com/',
  title: 'Example',
  og_image: null,
  redirected_to: null,
  error: null,
  outcome: 'ok',
  block_signal: null,
  http_status: 200,
  hosting_platform: null,
  hosting_cdn: null,
  screenshot_key: SCREENSHOT_KEY,
  og_image_key: null,
  nsfw_label: 'safe',
  nsfw_classified_at: null,
  alt_text: null,
  capture_quality: null,
  site_category: null,
  vision_model: null,
  captured_at: null,
}

function scanRow(overrides: Partial<ScanRow> = {}): ScanRow {
  return { ...BASE_ROW, ...overrides }
}

// Channels keeps send keys for a year, so each test replies to its own post.
let TARGET: { postUri: string, postCid: string, rootUri: string, rootCid: string }
let mentions = 0

const imageInput = (overrides: Partial<PostImageInput> = {}): PostImageInput => ({
  screenshotKey: null,
  ogImageKey: null,
  captureQuality: null,
  nsfwLabel: 'safe',
  ...overrides,
})

test('choosePostImage prefers the screenshot', () => {
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY })), 'screenshot')
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, ogImageKey: OG_KEY })), 'screenshot')
  assert.equal(choosePostImage(imageInput({ ogImageKey: OG_KEY })), 'og-image')
  assert.equal(choosePostImage(imageInput()), 'none')
})

test('choosePostImage drops a screenshot whose capture was not ok', () => {
  for (const captureQuality of ['cookie-wall', 'bot-challenge', 'error-page', 'blank', 'parked', 'login-wall', 'overlay']) {
    assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, captureQuality })), 'none')
    assert.equal(
      choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, ogImageKey: OG_KEY, captureQuality })),
      'og-image',
    )
  }
})

test('choosePostImage posts no image that moderation did not read', () => {
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, nsfwLabel: null })), 'none')
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, ogImageKey: OG_KEY, nsfwLabel: null })), 'none')
  assert.equal(choosePostImage(imageInput({ ogImageKey: OG_KEY, nsfwLabel: null })), 'none')
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, nsfwLabel: 'nsfw' })), 'screenshot')
})

test('choosePostImage treats a capture with no quality verdict as usable', () => {
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, captureQuality: null })), 'screenshot')
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, captureQuality: 'ok' })), 'screenshot')
})

test('a reply never fetches the upstream og:image, even when the Blob copy is missing', async () => {
  await blob.delete(OG_KEY)

  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ capture_quality: 'blank', og_image_key: OG_KEY, og_image: OG_UPSTREAM }))

  assert.equal(await thumbFill(), undefined)
})

test('a reply carries no image when moderation never read the capture', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: null, og_image_key: OG_KEY, og_image: OG_UPSTREAM }))

  assert.equal(await thumbFill(), undefined)
})

test('a reply is one threaded card with an idempotency key per mention and domain', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow())

  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.message.text, 'example.com is built with Nuxt v4.3.0.')
  assert.equal(sent[0]!.message.reply.parent.uri, TARGET.postUri)
  assert.equal(sent[0]!.message.reply.root.uri, TARGET.rootUri)
  assert.equal(sent[0]!.options.idempotencyKey, `reply:${TARGET.postUri}:example.com`)
  assert.equal(await thumbFill(), SCREENSHOT_FILL)
})

test('a reply with an unusable capture carries the porn self-label and no image', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: 'nsfw', capture_quality: 'cookie-wall' }))

  assert.deepEqual(sent[0]!.message.labels, ['porn'])
  assert.equal(await thumbFill(), undefined)
})

test('a reply falls back to the og:image and keeps its label', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({
    nsfw_label: 'nsfw',
    capture_quality: 'login-wall',
    og_image_key: OG_KEY,
  }))

  assert.equal(await thumbFill(), OG_FILL)
  assert.deepEqual(sent[0]!.message.labels, ['porn'])
})

test('a suggestive reply gets the sexual self-label and a safe one gets none', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: 'suggestive' }))
  await replyOnBluesky({ ...TARGET, postUri: `${TARGET.postUri}b` }, 'example.com', 'example.com', scanRow({ nsfw_label: 'safe' }))

  assert.deepEqual(sent[0]!.message.labels, ['sexual'])
  assert.equal(sent[1]!.message.labels, undefined)
})

test('a reply never uploads an unusable screenshot', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ capture_quality: 'bot-challenge', og_image_key: OG_KEY }))

  assert.equal(await thumbFill(), OG_FILL)
})

test('a reply keeps the self-label when its thumb cannot be fetched', async () => {
  await blob.delete(SCREENSHOT_KEY)

  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: 'nsfw' }))

  assert.deepEqual(sent[0]!.message.labels, ['porn'])
  assert.equal(await thumbFill(), undefined)
})

test('a thumb over 1 MB is skipped for the next source', async () => {
  await putImage(SCREENSHOT_KEY, SCREENSHOT_FILL, 1_000_001)

  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ og_image_key: OG_KEY }))

  assert.equal(await thumbFill(), OG_FILL)
})

test('a reply with an unusable capture and no og:image posts no thumb and keeps the self-label', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: 'suggestive', capture_quality: 'cookie-wall' }))

  assert.equal(await thumbFill(), undefined)
  assert.deepEqual(sent[0]!.message.labels, ['sexual'])
})

test('a reply for a domain that is not Nuxt carries no thumb', async () => {
  await replyOnBluesky(TARGET, 'plain.example', 'plain.example', scanRow({ domain: 'plain.example', is_nuxt: false }))

  assert.equal(await thumbFill(), undefined)
})

test('a failed send throws so the request stays pending', async () => {
  setChannelRuntimeRegistry({
    bluesky: async () => defineChannel({ adapter: { kind: 'bluesky', send: () => { throw new Error('down') } } }),
  })

  await assert.rejects(replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow()))
})
