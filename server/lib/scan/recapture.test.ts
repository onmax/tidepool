import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createTestDb } from '../../../test/test-db.ts'
import { setDb } from '../store.ts'

// A screenshot is taken only when a vision model can moderate it. The screenshotter is a stub.
process.env.AI_GATEWAY_API_KEY = 'test'

const db = await createTestDb()
setDb(db)
after(() => db.close())

const { recaptureImage } = await import('./index.ts')
const { remoteCapture, setScreenshotter } = await import('./remote.ts')

const VISION = { model: 'gemini-test', safety: 'safe', capture: 'ok', category: 'docs', altText: 'Docs page' } as const

test('recaptureImage hands the vision result back', async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response('<html><head><title>Recaptured</title></head><body>hello</body></html>', {
    status: 200,
    headers: { 'content-type': 'text/html' },
  })) as typeof fetch
  setScreenshotter(async () => ({
    imageKey: 'k/shot.jpg',
    imageUrl: null,
    width: 1280,
    height: 800,
    bytes: 1234,
    capturedAt: 1234,
    nsfw: { label: 'safe', score: null, categories: { model: 'gemini-test' } },
    vision: VISION,
    error: null,
  }))

  try {
    const outcome = await recaptureImage('example.com')
    assert.deepEqual(outcome.vision, VISION)
    assert.equal(outcome.screenshotKey, 'k/shot.jpg')
    assert.equal(outcome.nsfwLabel, 'safe')
    assert.equal(outcome.title, 'Recaptured')
  }
  finally {
    globalThis.fetch = originalFetch
  }
})

test('no screenshot is taken when no vision model can moderate it', async () => {
  let shots = 0
  setScreenshotter(async () => { shots++; return null })
  process.env.AI_GATEWAY_API_KEY = ''
  try {
    assert.equal(await remoteCapture('https://example.com/', 'example.com'), null)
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
    await remoteCapture('https://a.example/', 'a.example', { submitted: true })
    await remoteCapture('https://b.example/', 'b.example', { submitted: true })
    await remoteCapture('https://c.example/', 'c.example')
    assert.equal(shots, 2)
  }
  finally {
    delete process.env.MAX_SUBMIT_VISION_PER_DAY
  }
})
