import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'

process.env.BLOB_PUBLIC_URL = 'https://blob.test'

const { defineChannel } = await import('vite-hub/channels')
const { setChannelRuntimeRegistry } = await import('vite-hub/channels/server')
const { replyOnBluesky } = await import('./bluesky-reply.ts')
const { choosePostImage, postImageUrl } = await import('./image.ts')
type ScanRow = import('../store.ts').ScanRow
type PostImageInput = import('./image.ts').PostImageInput

const BSKY_CID = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm'

interface Sent {
  message: { text: string, card: { uri: string, thumb?: Blob }, labels?: string[], reply: { root: { uri: string }, parent: { uri: string } } }
  options: { idempotencyKey?: string }
}

const realFetch = globalThis.fetch
let images: string[]
let sent: Sent[]
let missingImages: Set<string>
let imageBytes: number

beforeEach(() => {
  const uri = `at://did:plc:alice/app.bsky.feed.post/${++mentions}`
  TARGET = { postUri: uri, postCid: BSKY_CID, rootUri: uri, rootCid: BSKY_CID }
  images = []
  sent = []
  missingImages = new Set()
  imageBytes = 11
  setChannelRuntimeRegistry({
    bluesky: async () => defineChannel({
      adapter: { kind: 'bluesky', send: (message: Sent['message'], options: Sent['options']) => { sent.push({ message, options }); return { id: String(sent.length) } } },
    }),
  })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (missingImages.has(url)) return new Response('missing', { status: 404 })
    images.push(url)
    return new Response(new Uint8Array(imageBytes), { status: 200, headers: { 'content-type': 'image/jpeg' } })
  }) as typeof fetch
})

after(() => {
  setChannelRuntimeRegistry(undefined)
  globalThis.fetch = realFetch
})

const SCREENSHOT_KEY = 'shots/example.com.jpg'
const SCREENSHOT_URL = 'https://blob.test/shots/example.com.jpg'
const OG_KEY = 'og/example.com.png'
const OG_URL = 'https://blob.test/og/example.com.png'
const OG_UPSTREAM = 'https://example.com/og.png'

const BASE_ROW: ScanRow = {
  domain: 'example.com',
  scanned_at: 1_800_000_000_000,
  is_nuxt: 1,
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
  nsfw_label: null,
  nsfw_score: null,
  nsfw_categories: null,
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
  ogImage: null,
  captureQuality: null,
  ...overrides,
})

test('choosePostImage prefers the screenshot a channel wants', () => {
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY }), 'screenshot'), 'screenshot')
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY }), 'og-image'), 'screenshot')
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, ogImageKey: OG_KEY }), 'og-image'), 'og-image')
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, ogImageKey: OG_KEY }), 'screenshot'), 'screenshot')
})

test('choosePostImage drops a screenshot whose capture was not ok', () => {
  for (const captureQuality of ['cookie-wall', 'bot-challenge', 'error-page', 'blank', 'parked', 'login-wall', 'overlay']) {
    assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, captureQuality }), 'screenshot'), 'none')
    assert.equal(
      choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, ogImageKey: OG_KEY, captureQuality }), 'screenshot'),
      'og-image',
    )
    assert.equal(
      choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, ogImage: OG_UPSTREAM, captureQuality }), 'og-image'),
      'og-image',
    )
  }
})

test('choosePostImage treats an unclassified capture as usable', () => {
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, captureQuality: null }), 'screenshot'), 'screenshot')
  assert.equal(choosePostImage(imageInput({ screenshotKey: SCREENSHOT_KEY, captureQuality: 'ok' }), 'screenshot'), 'screenshot')
})

test('postImageUrl falls back to the upstream og:image', () => {
  assert.equal(postImageUrl(imageInput({ screenshotKey: SCREENSHOT_KEY }), 'screenshot'), SCREENSHOT_URL)
  assert.equal(postImageUrl(imageInput({ ogImageKey: OG_KEY, ogImage: OG_UPSTREAM }), 'og-image'), OG_URL)
  assert.equal(postImageUrl(imageInput({ ogImage: OG_UPSTREAM }), 'og-image'), OG_UPSTREAM)
  assert.equal(postImageUrl(imageInput(), 'none'), null)
})

test('a reply is one threaded card with an idempotency key per mention and domain', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow())

  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.message.text, 'example.com is built with Nuxt v4.3.0.')
  assert.equal(sent[0]!.message.reply.parent.uri, TARGET.postUri)
  assert.equal(sent[0]!.message.reply.root.uri, TARGET.rootUri)
  assert.equal(sent[0]!.options.idempotencyKey, `reply:${TARGET.postUri}:example.com`)
  assert.deepEqual(images, [SCREENSHOT_URL])
  assert.ok(sent[0]!.message.card.thumb)
})

test('a reply with an unusable capture carries the porn self-label and no image', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: 'nsfw', capture_quality: 'cookie-wall' }))

  assert.deepEqual(sent[0]!.message.labels, ['porn'])
  assert.equal(sent[0]!.message.card.thumb, undefined)
  assert.deepEqual(images, [])
})

test('a reply falls back to the og:image and keeps its label', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({
    nsfw_label: 'nsfw',
    capture_quality: 'login-wall',
    og_image_key: OG_KEY,
  }))

  assert.deepEqual(images, [OG_URL])
  assert.deepEqual(sent[0]!.message.labels, ['porn'])
  assert.ok(sent[0]!.message.card.thumb)
})

test('a suggestive reply gets the sexual self-label and a safe one gets none', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: 'suggestive' }))
  await replyOnBluesky({ ...TARGET, postUri: `${TARGET.postUri}b` }, 'example.com', 'example.com', scanRow({ nsfw_label: 'safe' }))

  assert.deepEqual(sent[0]!.message.labels, ['sexual'])
  assert.equal(sent[1]!.message.labels, undefined)
})

test('a reply never uploads an unusable screenshot', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ capture_quality: 'bot-challenge', og_image_key: OG_KEY }))

  assert.deepEqual(images, [OG_URL])
})

test('a reply keeps the self-label when its thumb cannot be fetched', async () => {
  missingImages.add(SCREENSHOT_URL)

  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: 'nsfw' }))

  assert.deepEqual(sent[0]!.message.labels, ['porn'])
  assert.equal(sent[0]!.message.card.thumb, undefined)
})

test('a thumb over 1 MB is skipped for the next source', async () => {
  imageBytes = 1_000_001

  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ og_image_key: OG_KEY }))

  assert.deepEqual(images, [SCREENSHOT_URL, OG_URL])
  assert.equal(sent[0]!.message.card.thumb, undefined)
})

test('a reply with an unusable capture and no og:image posts no thumb and keeps the self-label', async () => {
  await replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow({ nsfw_label: 'suggestive', capture_quality: 'cookie-wall' }))

  assert.deepEqual(images, [])
  assert.equal(sent[0]!.message.card.thumb, undefined)
  assert.deepEqual(sent[0]!.message.labels, ['sexual'])
})

test('a reply for a domain that is not Nuxt carries no thumb', async () => {
  await replyOnBluesky(TARGET, 'plain.example', 'plain.example', scanRow({ domain: 'plain.example', is_nuxt: 0 }))

  assert.deepEqual(images, [])
  assert.equal(sent[0]!.message.card.thumb, undefined)
})

test('a failed send throws so the request stays pending', async () => {
  setChannelRuntimeRegistry({
    bluesky: async () => defineChannel({ adapter: { kind: 'bluesky', send: () => { throw new Error('down') } } }),
  })

  await assert.rejects(replyOnBluesky(TARGET, 'example.com', 'example.com', scanRow()))
})
