import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createTestDb } from '../../../test/test-db.ts'
import { setDb } from '../store.ts'

// A screenshot is taken only when a vision model can moderate it. The screenshotter is a stub.
process.env.AI_GATEWAY_API_KEY = 'test'

const db = await createTestDb()
setDb(db)
after(() => db.close())

const { captureForDomain } = await import('./index.ts')
const { captureScreenshot, setScreenshotter } = await import('./screenshot.ts')

const VISION = { model: 'gemini-test', safety: 'safe', capture: 'ok', category: 'docs', altText: 'Docs page' } as const

test('a capture without a verdict stores neither image', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(null, { status: 200, headers: { 'content-type': 'image/png' } })) as typeof fetch
  setScreenshotter(async () => ({ imageKey: null, capturedAt: 1234, vision: null, visionCalled: true, error: 'vision: no verdict' }))
  try {
    const outcome = await captureForDomain('example.com', 'https://example.com/', 'https://example.com/og.png')
    assert.equal(outcome.screenshotKey, null)
    assert.equal(outcome.ogImageKey, null)
    assert.equal(outcome.nsfwLabel, null)
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('a capture that failed before the vision model read it gives its vision slot back', async () => {
  let shots = 0
  setScreenshotter(async () => { shots++; return { imageKey: null, capturedAt: 1234, vision: null, visionCalled: false, error: 'browser: timeout' } })
  await db.query(`DELETE FROM meta WHERE key LIKE 'budget:%'`)
  process.env.MAX_VISION_PER_DAY = '1'
  try {
    await captureScreenshot('https://a.example/', 'a.example')
    await captureScreenshot('https://b.example/', 'b.example')
    assert.equal(shots, 2)
  }
  finally {
    delete process.env.MAX_VISION_PER_DAY
  }
})

test('no screenshot is taken when no vision model can moderate it', async () => {
  let shots = 0
  setScreenshotter(async () => { shots++; return null })
  process.env.AI_GATEWAY_API_KEY = ''
  try {
    assert.equal(await captureScreenshot('https://example.com/', 'example.com'), null)
    assert.equal(shots, 0)
  }
  finally {
    process.env.AI_GATEWAY_API_KEY = 'test'
  }
})

test('submitted scans use only their share of the vision budget', async () => {
  let shots = 0
  setScreenshotter(async () => { shots++; return null })
  process.env.MAX_SUBMIT_VISION_PER_DAY = '1'
  try {
    await captureScreenshot('https://a.example/', 'a.example', { submitted: true })
    await captureScreenshot('https://b.example/', 'b.example', { submitted: true })
    await captureScreenshot('https://c.example/', 'c.example')
    assert.equal(shots, 2)
  }
  finally {
    delete process.env.MAX_SUBMIT_VISION_PER_DAY
  }
})
