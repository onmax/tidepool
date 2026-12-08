import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createTestDb } from '../../test/test-db.ts'
import type { Db } from './db/client.ts'

let store: typeof import('./store.ts')
let db: Db

before(async () => {
  db = await createTestDb()
  store = await import('./store.ts')
  store.setDb(db)
})

after(async () => {
  await db.close()
})

test('a recorded notification reads as notified and is recorded once', async () => {
  await store.recordNotification('sink.example', 'sink')
  await store.recordNotification('sink.example', 'sink')
  const rows = await db.query<{ posted_at: number }>(
    'SELECT posted_at FROM notifications WHERE domain = $1 AND channel = $2',
    ['sink.example', 'sink'],
  )
  assert.equal(rows.length, 1)
  assert.ok(rows[0]!.posted_at > 0)
})

test('re-observing the same state bumps observations on the same row', async () => {
  const input = {
    domain: 'stable.example',
    isNuxt: true,
    nuxtVersion: '4.0.0',
    outcome: 'ok' as const,
    blockSignal: null,
  }
  await store.recordVersionCheck(input)
  await store.recordVersionCheck(input)
  const row = await store.lastVersionCheck('stable.example')
  assert.equal(row!.observations, 2)
  assert.ok(row!.id > 0)
  const count = await db.one<{ c: number }>(
    'SELECT COUNT(*) AS c FROM version_checks WHERE domain = $1',
    ['stable.example'],
  )
  assert.equal(count!.c, 1)
})

test('a changed state appends a new row', async () => {
  await store.recordVersionCheck({
    domain: 'changed.example',
    isNuxt: true,
    nuxtVersion: '4.0.0',
    outcome: 'ok',
    blockSignal: null,
    checkedAt: 1_000,
  })
  await store.recordVersionCheck({
    domain: 'changed.example',
    isNuxt: false,
    nuxtVersion: null,
    outcome: 'ok',
    blockSignal: null,
    checkedAt: 2_000,
  })
  const count = await db.one<{ c: number }>(
    'SELECT COUNT(*) AS c FROM version_checks WHERE domain = $1',
    ['changed.example'],
  )
  assert.equal(count!.c, 2)
  assert.equal((await store.lastVersionCheck('changed.example'))!.is_nuxt, 0)
})

test('recordDomainSeen counts repeat sightings', async () => {  await store.recordDomainSeen('seen.example')
  await store.recordDomainSeen('seen.example')
  const row = await db.one<{ seen_count: number }>(
    'SELECT seen_count FROM domains WHERE domain = $1',
    ['seen.example'],
  )
  assert.equal(row!.seen_count, 2)
})

test('detection, capture and vision writes share one row without clobbering each other', async () => {
  await store.recordDetection({
    domain: 'vision.example',
    isNuxt: true,
    nuxtVersion: '4.0.0',
    confidence: 10,
    signals: '[{"name":"html"}]',
    finalUrl: 'https://vision.example/',
    title: 'Vision',
    ogImage: null,
    redirectedTo: null,
    error: 'detect-warn',
    outcome: 'ok',
    blockSignal: null,
    httpStatus: 200,
    hostingPlatform: 'vercel',
    hostingCdn: 'cloudflare',
  })
  const scannedAt = (await store.getScan('vision.example'))!.scanned_at
  assert.equal(await store.recordCapture({
    domain: 'vision.example',
    scannedAt,
    ogImage: 'https://vision.example/og.png',
    screenshotKey: '/shots/vision.jpg',
    ogImageKey: '/og/vision.jpg',
    nsfwLabel: 'safe',
    nsfwScore: 0.01,
    nsfwCategories: '{}',
    nsfwClassifiedAt: 1234,
    error: null,
    vision: { model: 'gemini', safety: 'safe', capture: 'ok', category: 'saas', altText: 'A SaaS landing page' },
  }), true)

  const row = await store.getScan('vision.example')
  assert.equal(row?.alt_text, 'A SaaS landing page')
  assert.equal(row?.capture_quality, 'ok')
  assert.equal(row?.site_category, 'saas')
  assert.equal(row?.vision_model, 'gemini')
  assert.equal(row?.nsfw_label, 'safe')
  assert.equal(row?.nsfw_score, 0.01)
  assert.equal(row?.error, 'detect-warn')
  assert.equal(row?.hosting_platform, 'vercel')
})

test('a capture of a replaced scan stores nothing, and a blocked capture marks the scan blocked', async () => {
  const capture = { domain: 'vision.example', ogImage: null, screenshotKey: null, ogImageKey: null, nsfwLabel: null, nsfwScore: null, nsfwCategories: null, nsfwClassifiedAt: null, error: 'screenshot: blocked' }
  const before = (await store.getScan('vision.example'))!
  assert.equal(await store.recordCapture({ ...capture, scannedAt: before.scanned_at - 1, blocked: true }), false)
  assert.equal((await store.getScan('vision.example'))?.screenshot_key, '/shots/vision.jpg')

  assert.equal(await store.recordCapture({ ...capture, scannedAt: before.scanned_at, blocked: true }), true)
  const row = await store.getScan('vision.example')
  assert.equal(row?.outcome, 'blocked')
  assert.equal(row?.block_signal, 'egress-blocked')
  assert.equal(row?.screenshot_key, '/shots/vision.jpg')
  assert.equal(row?.og_image_key, '/og/vision.jpg')
})

test('recordRescanImage writes the vision columns and replaces the whole NSFW group', async () => {
  await store.recordDetection({
    domain: 'rescan.example',
    isNuxt: true,
    nuxtVersion: '4.0.0',
    confidence: 12,
    signals: '[{"name":"html"}]',
    finalUrl: 'https://rescan.example/',
    title: 'Before',
    ogImage: null,
    redirectedTo: null,
    error: null,
    outcome: 'ok',
    blockSignal: null,
    httpStatus: 200,
    hostingPlatform: null,
    hostingCdn: null,
  })
  await db.query(
    `UPDATE scans SET nsfw_label = 'suggestive', nsfw_score = 0.66, nsfw_categories = '{"Sexy":0.66}' WHERE domain = $1`,
    ['rescan.example'],
  )

  await store.recordRescanImage({
    domain: 'rescan.example',
    finalUrl: 'https://rescan.example/',
    title: 'Rescanned',
    ogImage: null,
    screenshotKey: '/k/rescan.jpg',
    ogImageKey: null,
    nsfwLabel: 'safe',
    nsfwScore: null,
    nsfwCategories: '{"model":"gemini"}',
    nsfwClassifiedAt: 4242,
    vision: { model: 'gemini', safety: 'safe', capture: 'cookie-wall', category: 'blog', altText: 'A blog' },
    error: null,
  })

  const row = await store.getScan('rescan.example')
  assert.equal(row?.nsfw_label, 'safe')
  assert.equal(row?.nsfw_score, null)
  assert.equal(row?.nsfw_categories, '{"model":"gemini"}')
  assert.equal(row?.nsfw_classified_at, 4242)
  assert.equal(row?.alt_text, 'A blog')
  assert.equal(row?.capture_quality, 'cookie-wall')
  assert.equal(row?.site_category, 'blog')
  assert.equal(row?.vision_model, 'gemini')
  assert.equal(row?.title, 'Rescanned')
  assert.equal(row?.is_nuxt, 1)
  assert.equal(row?.confidence, 12)
  assert.equal(row?.signals, '[{"name":"html"}]')
})

test('a rescan that could not classify leaves the existing classification alone', async () => {
  await store.recordRescanImage({
    domain: 'rescan.example',
    finalUrl: 'https://rescan.example/',
    title: null,
    ogImage: null,
    screenshotKey: null,
    ogImageKey: null,
    nsfwLabel: null,
    nsfwScore: null,
    nsfwCategories: null,
    nsfwClassifiedAt: null,
    vision: null,
    error: 'screenshot: scanner unavailable',
  })

  const row = await store.getScan('rescan.example')
  assert.equal(row?.nsfw_label, 'safe')
  assert.equal(row?.nsfw_categories, '{"model":"gemini"}')
  assert.equal(row?.nsfw_classified_at, 4242)
  assert.equal(row?.alt_text, 'A blog')
  assert.equal(row?.capture_quality, 'cookie-wall')
  assert.equal(row?.site_category, 'blog')
  assert.equal(row?.vision_model, 'gemini')
  assert.equal(row?.title, 'Rescanned')
  assert.equal(row?.error, 'screenshot: scanner unavailable')
  assert.equal(row?.screenshot_key, '/k/rescan.jpg', 'a failed rescan keeps the last screenshot')

  await db.query(
    `UPDATE scans SET nsfw_label = 'suggestive', nsfw_score = 0.66, nsfw_categories = '{"Sexy":0.66}' WHERE domain = $1`,
    ['rescan.example'],
  )
  await store.recordRescanImage({
    domain: 'rescan.example',
    finalUrl: 'https://rescan.example/',
    title: null,
    ogImage: null,
    screenshotKey: null,
    ogImageKey: null,
    nsfwLabel: null,
    nsfwScore: null,
    nsfwCategories: null,
    nsfwClassifiedAt: null,
    vision: null,
    error: 'screenshot: scanner unavailable',
  })
  assert.equal((await store.getScan('rescan.example'))?.nsfw_score, 0.66)
})
