import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { createTestDb } from '../../../test/test-db.ts'
import { setDb } from '../store.ts'

const db = await createTestDb()
setDb(db)
after(() => db.close())

const { recaptureImage } = await import('./index.ts')
const { setScreenshotter } = await import('./remote.ts')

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
