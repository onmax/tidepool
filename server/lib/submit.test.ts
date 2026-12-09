import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as v from 'valibot'
import { createTestDb } from '../../test/test-db.ts'
import { queueSubmit, SubmitSchema, toDomain, type SubmitDeps } from './submit.ts'
import { publishBudgetedDetect } from './pipeline/firehose.ts'
import type { Messages, Publisher } from './pipeline/index.ts'
import { setDb, type ScanRow } from './store.ts'

setDb(await createTestDb())

interface Recorded {
  topic: string
  message: Messages['detect']
  key: string | undefined
}

function makeDeps(overrides: Partial<SubmitDeps> = {}): { deps: SubmitDeps, published: Recorded[], seen: string[] } {
  const published: Recorded[] = []
  const seen: string[] = []
  const publish: Publisher = {
    async send(topic, message, options) {
      published.push({ topic, message: message as Messages['detect'], key: options?.idempotencyKey })
    },
  }
  const deps: SubmitDeps = {
    publish: overrides.publish ?? publish,
    getScan: overrides.getScan ?? (async () => undefined),
    recordDomainSeen: overrides.recordDomainSeen ?? (async (domain) => { seen.push(domain) }),
    now: overrides.now ?? (() => Date.now()),
  }
  return { deps, published, seen }
}

const EMPTY_SCAN: Omit<ScanRow, 'domain' | 'scanned_at' | 'is_nuxt' | 'confidence' | 'signals'> = {
  nuxt_version: null,
  final_url: null,
  title: null,
  og_image: null,
  screenshot_key: null,
  og_image_key: null,
  captured_at: null,
  nsfw_label: null,
  nsfw_classified_at: null,
  redirected_to: null,
  error: null,
  outcome: 'ok',
  block_signal: null,
  http_status: 200,
  hosting_platform: null,
  hosting_cdn: null,
  alt_text: null,
  capture_quality: null,
  site_category: null,
  vision_model: null,
}

function check(url: unknown): { domain?: string, error?: string } {
  const result = v.safeParse(SubmitSchema, { url })
  return result.success ? { domain: result.output.url } : { error: result.issues[0].message }
}

test('rejects a missing, non-string or oversized url', () => {
  assert.deepEqual(check(''), { error: 'enter a domain or url first' })
  assert.deepEqual(check('   '), { error: 'enter a domain or url first' })
  assert.ok(check(42).error)
  assert.match(check('a'.repeat(600)).error!, /too long/)
})

test('rejects invalid urls and non-http(s) schemes', () => {
  assert.deepEqual(check('not a url at all'), { error: 'invalid url' })
  assert.deepEqual(check('mailto:hi@example.com'), { error: 'invalid url' })
})

test('rejects domains on the global skip list', () => {
  assert.deepEqual(check('https://github.com/someone'), { error: 'domain is on the global skip list' })
})

test('accepts bare hostnames and canonicalises www.', () => {
  assert.deepEqual(check('nuxt.com'), { domain: 'nuxt.com' })
  assert.deepEqual(check(' https://www.vuejs.org/guide '), { domain: 'vuejs.org' })
})

test('publishes detection for a fresh domain and returns queued', async () => {
  const { deps, published, seen } = makeDeps()
  const r = await queueSubmit('nuxt.com', deps)
  assert.deepEqual(r, { domain: 'nuxt.com', status: 'queued', scannedAt: null })
  assert.deepEqual(seen, ['nuxt.com'])
  assert.equal(published.length, 1)
  assert.equal(published[0]!.topic, 'detect')
  assert.deepEqual(published[0]!.message, { domain: 'nuxt.com', reason: 'submit' })
  assert.equal(published[0]!.key, 'detect:submit:nuxt.com')
})

test('returns recently-scanned for domains scanned within RESCAN_AFTER_MS', async () => {
  const scannedAt = Date.now()
  const scan: ScanRow = {
    ...EMPTY_SCAN,
    domain: 'roe.dev',
    scanned_at: scannedAt,
    is_nuxt: true,
    nuxt_version: '3.99.0',
    confidence: 100,
    signals: '[]',
    final_url: 'https://roe.dev',
  }
  const { deps, published } = makeDeps({ getScan: async d => d === 'roe.dev' ? scan : undefined })
  const r = await queueSubmit('roe.dev', deps)
  assert.deepEqual(r, { domain: 'roe.dev', status: 'recently-scanned', scannedAt })
  assert.deepEqual(published, [])
})

test('an errored scan does not hold a new submission back, and its retry has its own key', async () => {
  const errored: ScanRow = {
    ...EMPTY_SCAN,
    domain: 'flaky.example',
    scanned_at: 1_700_000_000_000,
    is_nuxt: false,
    confidence: 0,
    signals: [],
    error: 'fetch failed',
    outcome: 'error',
  }
  const { deps, published } = makeDeps({ getScan: async d => d === 'flaky.example' ? errored : undefined })
  const r = await queueSubmit('flaky.example', { ...deps, now: () => 1_700_000_060_000 })
  assert.equal(r.status, 'queued')
  assert.deepEqual(published.map(p => p.key), ['detect:submit:flaky.example:1700000000000'])
})

test('treats an old scan as not-recent and re-publishes detection', async () => {
  const ancient: ScanRow = {
    ...EMPTY_SCAN,
    domain: 'example.com',
    scanned_at: 1000,
    is_nuxt: false,
    confidence: 0,
    signals: '[]',
  }
  const { deps, published } = makeDeps({ getScan: async () => ancient })
  const r = await queueSubmit('example.com', deps)
  assert.equal(r.status, 'queued')
  assert.deepEqual(published[0]!.message, { domain: 'example.com', reason: 'submit' })
})

test('measures scan freshness from after the scan lookup', async () => {
  const start = 1_800_000_000_000
  let clock = start
  const { config } = await import('./config.ts')
  const { deps, published } = makeDeps({
    now: () => clock,
    getScan: async (domain) => {
      clock += 5_000
      return { ...EMPTY_SCAN, domain, scanned_at: start - config.rescanAfterMs + 1_000, is_nuxt: true, confidence: 10, signals: '[]' }
    },
  })
  const r = await queueSubmit('nuxt.com', deps)
  assert.equal(r.status, 'queued')
  assert.equal(published.length, 1)
})

test('operations accept the domains a submission accepts and refuse the rest', () => {
  assert.equal(toDomain('https://Example.com/path?q=1'), 'example.com')
  for (const input of ['127.0.0.1', 'http://localhost:3000/', 'http://[::1]/', '10.0.0.1', 'not a domain']) {
    assert.throws(() => toDomain(input), `${input} was accepted`)
  }
})

test('a submission counts against the hourly detect budget', async () => {
  process.env.MAX_DETECTS_PER_HOUR = '1'
  try {
    const now = 1_900_000_000_000
    const { deps, published } = makeDeps({ now: () => now })
    assert.equal((await queueSubmit('first.example', deps)).status, 'queued')
    assert.equal((await queueSubmit('second.example', deps)).status, 'busy')
    assert.deepEqual(published.map(p => p.message.domain), ['first.example'])
  }
  finally {
    delete process.env.MAX_DETECTS_PER_HOUR
  }
})

test('a busy firehose leaves room in the detect budget for submissions', async () => {
  process.env.MAX_DETECTS_PER_HOUR = '3'
  process.env.MAX_FIREHOSE_DETECTS_PER_HOUR = '2'
  try {
    const now = 1_900_010_000_000
    const { deps, published } = makeDeps({ now: () => now })
    const firehose = []
    for (const domain of ['a.example', 'b.example', 'c.example']) {
      firehose.push(await publishBudgetedDetect(deps.publish, { domain, reason: 'firehose' }, now))
    }
    assert.deepEqual(firehose, [true, true, false])
    assert.equal((await queueSubmit('submitted.example', deps)).status, 'queued')
    assert.equal((await queueSubmit('late.example', deps)).status, 'busy')
    assert.deepEqual(published.map(p => p.message.domain), ['a.example', 'b.example', 'submitted.example'])
  }
  finally {
    delete process.env.MAX_DETECTS_PER_HOUR
    delete process.env.MAX_FIREHOSE_DETECTS_PER_HOUR
  }
})
