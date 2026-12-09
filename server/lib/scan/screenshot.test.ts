import { after, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { blob } from 'vite-hub/blob'
import { setupViteHubTest } from 'vite-hub/test'
import { createTestDb } from '../../../test/test-db.ts'
import { setVisionVerdict } from '../../../test/vision-model.ts'
import { setDb } from '../store.ts'

// A screenshot is taken only when a vision model can moderate it.
process.env.AI_GATEWAY_API_KEY = 'test'

const hub = setupViteHubTest()
const db = await createTestDb()
setDb(db)
after(() => db.close())

const { captureForDomain } = await import('./index.ts')
const { captureScreenshot } = await import('./screenshot.ts')

const SHOT = { image: new Uint8Array([0xFF, 0xD8, 0xFF]), pageText: 'Docs' }
const VERDICT = { safety: 'safe', capture: 'ok', category: 'docs', altText: 'Docs page' }

beforeEach(async () => {
  await hub.reset()
  await db.query('DELETE FROM budgets')
  hub.setBrowser('capture', () => SHOT)
  setVisionVerdict(VERDICT)
})

test('a capture without a verdict throws and stores neither image', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(null, { status: 200, headers: { 'content-type': 'image/png' } })) as typeof fetch
  setVisionVerdict(null)
  try {
    await assert.rejects(captureForDomain('example.com', 'https://example.com/', 'https://example.com/og.png'), /no verdict/)
    const [, listed] = await blob.list()
    assert.deepEqual(listed?.items, [])
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('a capture with a verdict stores the screenshot in Blob', async () => {
  const shot = await captureScreenshot('https://example.com/', 'example.com')
  assert.match(shot?.imageKey ?? '', /^screenshots\/example\.com\/\d+\.jpg$/)
  const [, file] = await blob.get(shot!.imageKey!)
  assert.deepEqual(new Uint8Array(await file!.arrayBuffer()), SHOT.image)
})

test('a capture that failed before the vision model read it throws and gives its vision slot back', async () => {
  hub.setBrowser('capture', () => { throw new Error('timeout') })
  process.env.MAX_VISION_PER_DAY = '1'
  try {
    await assert.rejects(captureScreenshot('https://a.example/', 'a.example'), /timeout/)
    await assert.rejects(captureScreenshot('https://b.example/', 'b.example'), /timeout/)
    assert.equal(hub.browserRuns.length, 2)
  }
  finally {
    delete process.env.MAX_VISION_PER_DAY
  }
})

test('no screenshot is taken when no vision model can moderate it', async () => {
  process.env.AI_GATEWAY_API_KEY = ''
  try {
    assert.equal(await captureScreenshot('https://example.com/', 'example.com'), null)
    assert.equal(hub.browserRuns.length, 0)
  }
  finally {
    process.env.AI_GATEWAY_API_KEY = 'test'
  }
})

test('submitted scans use only their share of the vision budget, and a spent budget throws', async () => {
  process.env.MAX_SUBMIT_VISION_PER_DAY = '1'
  try {
    await captureScreenshot('https://a.example/', 'a.example', { submitted: true })
    await assert.rejects(captureScreenshot('https://b.example/', 'b.example', { submitted: true }), /budget is spent/)
    await captureScreenshot('https://c.example/', 'c.example')
    assert.equal(hub.browserRuns.length, 2)
  }
  finally {
    delete process.env.MAX_SUBMIT_VISION_PER_DAY
  }
})

async function withOgImage(run: () => Promise<void>): Promise<void> {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(new Uint8Array([0x89, 0x50, 0x4E, 0x47]), { headers: { 'content-type': 'image/png' } })) as typeof fetch
  try {
    await run()
  }
  finally {
    globalThis.fetch = originalFetch
  }
}

async function visionCallsToday(): Promise<number> {
  return (await db.one<{ used: number }>(`SELECT used FROM budgets WHERE name = 'vision'`))?.used ?? 0
}

test('the og:image is stored only after the vision model read it too', () => withOgImage(async () => {
  const outcome = await captureForDomain('example.com', 'https://example.com/', 'https://example.com/og.png')
  assert.match(outcome.ogImageKey ?? '', /^og-images\/example\.com\/\d+\.png$/)
  assert.equal(await visionCallsToday(), 2)
}))

test('an og:image with an nsfw verdict is not stored', () => withOgImage(async () => {
  setVisionVerdict({ ...VERDICT, safety: 'nsfw' })
  const outcome = await captureForDomain('example.com', 'https://example.com/', 'https://example.com/og.png')
  assert.ok(outcome.screenshotKey)
  assert.equal(outcome.ogImageKey, null)
}))
