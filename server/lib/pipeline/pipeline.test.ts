import { test, before, after, beforeEach, afterEach } from 'node:test'
import assert from 'node:assert/strict'

process.env.BLUESKY_HANDLE = 'tidepool.test'
process.env.BLUESKY_REPLY_ALLOW_DIDS = 'did:plc:alice'
// A screenshot is taken only when a vision model can moderate it.
process.env.AI_GATEWAY_API_KEY = 'test'

const store = await import('../store.ts')
const { handleDetect, handleCapture, handleNotify, handleReply, idempotencyKey } = await import('./index.ts')
const { defineChannel } = await import('vite-hub/channels')
const { setChannelRuntimeRegistry } = await import('vite-hub/channels/server')
const { default: sink } = await import('../../channels/sink.ts')
const { onBlueskyMention } = await import('./bluesky.ts')
const { setupViteHubTest } = await import('vite-hub/test')
const { db } = await import('../db/vitehub.ts')
const { setVisionVerdict } = await import('../../../test/vision-model.ts')
const { config } = await import('../config.ts')
const { publishBudgetedDetect, recordFirehoseBatch } = await import('./firehose.ts')
const { flushPendingReplies, sweepPendingReplies, REPLY_MAX_AGE_MS, REPLY_MAX_ATTEMPTS, REPLY_SWEEP_MIN_AGE_MS } = await import('./replies.ts')
type Db = import('../db/client.ts').Db
type Publisher = import('./index.ts').Publisher
type Topic = import('./index.ts').Topic
type Messages = import('./index.ts').Messages
type BlueskyReplyMessage = import('./index.ts').BlueskyReplyMessage
type PublishOptions = import('./index.ts').PublishOptions
type Job = import('./index.ts').Job

const BSKY_CID = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm'
const VERDICT = { safety: 'safe', capture: 'ok', category: 'docs', altText: 'A docs page' } as const

const NUXT_HTML = `<!doctype html><html><head>
  <meta name="generator" content="Nuxt 4.3.0">
  <title>Nuxt site</title>
</head><body>
  <div id="__nuxt"></div>
  <script id="__NUXT_DATA__" type="application/json">[]</script>
</body></html>`

const SHOT = { image: new Uint8Array([0xFF, 0xD8, 0xFF]), pageText: 'A docs page' }

const PLAIN_HTML = `<!doctype html><html><head><title>Plain</title></head><body><p>hello</p></body></html>`

type Recorded = Job & { options: PublishOptions | undefined }

function recordingPublisher(): { publisher: Publisher, sent: Recorded[] } {
  const sent: Recorded[] = []
  const keys = new Set<string>()
  const publisher: Publisher = {
    async send(job, options) {
      sent.push({ ...job, options })
      if (keys.has(job.idempotencyKey)) return 'duplicate'
      keys.add(job.idempotencyKey)
      return 'queued'
    },
  }
  return { publisher, sent }
}

const realFetch = globalThis.fetch
const net = { discord: 0, blueskyPosts: 0 }
let blueskyRecords: Array<{ text: string, card?: { uri: string } }> = []
const failing = { bluesky: false }
let pages: Record<string, { html: string, url?: string }> = {}

function withUrl(response: Response, url: string): Response {
  Object.defineProperty(response, 'url', { value: url })
  return response
}

const hub = setupViteHubTest()

before(() => {
  setVisionVerdict(VERDICT)
})

beforeEach(async () => {
  await hub.reset()
  hub.setBrowser('capture', () => SHOT)
  net.discord = 0
  net.blueskyPosts = 0
  blueskyRecords = []
  failing.bluesky = false
  pages = {}
  // The Bluesky and Discord Channels are fakes that count what would go live. The sink is the real one.
  const bluesky = defineChannel({
    adapter: {
      kind: 'bluesky',
      send: (message: { text: string, card?: { uri: string } }) => {
        if (failing.bluesky) throw new Error('bluesky unavailable')
        net.blueskyPosts++
        blueskyRecords.push(message)
        return { id: String(net.blueskyPosts) }
      },
    },
  })
  const discord = defineChannel({ adapter: { kind: 'discord', send: () => { net.discord++; return { id: 'x' } } } })
  setChannelRuntimeRegistry({ bluesky: async () => bluesky, discord: async () => discord, sink: async () => sink })
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    const page = pages[url]
    if (page?.url) return new Response(null, { status: 302, headers: { location: page.url } })
    if (page) return withUrl(new Response(page.html, { status: 200, headers: { 'content-type': 'text/html' } }), url)
    return new Response('not found', { status: 404 })
  }) as typeof fetch
})

afterEach(() => {
  globalThis.fetch = realFetch
})

after(() => {
  setChannelRuntimeRegistry(undefined)
})

async function seedScan(domain: string, opts: { isNuxt?: boolean, scannedAt?: number, nuxtVersion?: string | null } = {}): Promise<void> {
  const isNuxt = opts.isNuxt ?? true
  await db.query(`
    INSERT INTO scans (domain, scanned_at, is_nuxt, nuxt_version, confidence, signals, final_url, title, outcome, http_status)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'ok', 200)
    ON CONFLICT (domain) DO UPDATE SET
      scanned_at = excluded.scanned_at,
      is_nuxt = excluded.is_nuxt,
      nuxt_version = excluded.nuxt_version,
      confidence = excluded.confidence,
      signals = excluded.signals,
      final_url = excluded.final_url,
      title = excluded.title
  `, [
    domain,
    opts.scannedAt ?? Date.now(),
    isNuxt,
    opts.nuxtVersion ?? (isNuxt ? '4.3.0' : null),
    isNuxt ? 15 : 0,
    '[]',
    `https://${domain}/`,
    domain,
  ])
}

function replyMessage(domain: string, suffix: string): BlueskyReplyMessage {
  const uri = `at://did:plc:alice/app.bsky.feed.post/${suffix}`
  return { channel: 'bluesky', postUri: uri, postCid: BSKY_CID, rootUri: uri, rootCid: BSKY_CID, authorDid: 'did:plc:alice', domain }
}

test('detect publishes capture for a Nuxt hit and stores the merged detection', async () => {
  pages['https://detect-nuxt.example/'] = { html: NUXT_HTML }
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'detect-nuxt.example', reason: 'firehose' }, { publish: publisher })

  const scan = await store.getScan('detect-nuxt.example')
  assert.equal(scan?.is_nuxt, true)
  assert.equal(scan?.nuxt_version, '4.3.0')
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.topic, 'capture')
  assert.deepEqual(sent[0]!.message, {
    domain: 'detect-nuxt.example',
    scannedAt: scan!.scanned_at,
    finalUrl: 'https://detect-nuxt.example/',
    candidateOgImage: null,
  })
  assert.match(sent[0]!.idempotencyKey, /^capture:detect-nuxt\.example@\d+$/)
  assert.equal((await store.lastVersionCheck('detect-nuxt.example'))?.nuxt_version, '4.3.0')

  pages['https://detect-nuxt.example/'] = { html: PLAIN_HTML }
  await handleDetect({ domain: 'detect-nuxt.example', reason: 'rescan' }, { publish: publisher })
  assert.equal((await store.getScan('detect-nuxt.example'))?.is_nuxt, true)

  await handleDetect({ domain: 'detect-nuxt.example', reason: 'rescan' }, { publish: publisher })
  assert.equal((await store.getScan('detect-nuxt.example'))?.is_nuxt, false)
})

test('a submitted scan stays submitted across a redirect and marks its capture', async () => {
  pages['https://submit-src.example/'] = { html: PLAIN_HTML, url: 'https://submit-dest.example/' }
  pages['https://submit-dest.example/'] = { html: NUXT_HTML }
  const { publisher, sent } = recordingPublisher()
  await handleDetect({ domain: 'submit-src.example', reason: 'submit' }, { publish: publisher })
  assert.deepEqual(sent[0]!.message, { domain: 'submit-dest.example', reason: 'submit', via: ['submit-src.example'] })
  await handleDetect(sent[0]!.message as Messages['detect'], { publish: publisher })
  assert.equal(sent[1]!.topic, 'capture')
  assert.equal((sent[1]!.message as Messages['capture']).submitted, true)
})

test('a rescan without notifications carries the intent to a capture that publishes no notification', async () => {
  const domain = 'rescan-quiet.example'
  await seedScan(domain, { scannedAt: Date.now() - 1_000 })
  pages[`https://${domain}/`] = { html: NUXT_HTML }
  const now = Date.now()

  const { publisher, sent } = recordingPublisher()
  await handleDetect({ domain, reason: 'rescan', notify: false }, { publish: publisher, now: () => now })
  assert.deepEqual(sent.map(s => s.message), [{ domain, scannedAt: now, finalUrl: `https://${domain}/`, candidateOgImage: null, notify: false }])

  const capture = recordingPublisher()
  await handleCapture(sent[0]!.message as Messages['capture'], { publish: capture.publisher })
  assert.deepEqual(capture.sent, [])
  assert.ok((await store.getScan(domain))?.screenshot_key)
})

test('detect publishes detection for the destination of a cross-domain redirect', async () => {
  pages['https://detect-redirect.example/'] = { html: PLAIN_HTML, url: 'https://detect-destination.example/' }
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'detect-redirect.example', reason: 'firehose' }, { publish: publisher })

  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.topic, 'detect')
  assert.deepEqual(sent[0]!.message, { domain: 'detect-destination.example', reason: 'redirect', via: ['detect-redirect.example'] })
  assert.match(sent[0]!.idempotencyKey, /^detect:redirect:detect-redirect\.example>detect-destination\.example:\d+$/)
})

test('a redirect counts against the detect budget, and a spent budget does not follow it', async () => {
  pages['https://spent-redirect.example/'] = { html: PLAIN_HTML, url: 'https://spent-destination.example/' }
  const { publisher, sent } = recordingPublisher()
  const hour = Math.floor(Date.now() / 3_600_000) * 3_600_000
  await db.query(`INSERT INTO budgets (name, window_start, used) VALUES ('detect', $1, 1000000) ON CONFLICT (name, window_start) DO UPDATE SET used = 1000000`, [hour])
  try {
    await handleDetect({ domain: 'spent-redirect.example', reason: 'firehose' }, { publish: publisher })
    await handleDetect({ domain: 'spent-redirect.example', reason: 'rescan' }, { publish: publisher })
  }
  finally {
    await db.query(`DELETE FROM budgets WHERE name = 'detect'`)
  }
  // The firehose redirect is refused; the rescan, which a person asked for, is followed.
  assert.deepEqual(sent.map(s => (s.message as Messages['detect']).reason), ['redirect'])
  assert.equal((await store.getScan('spent-redirect.example'))?.redirected_to, 'spent-destination.example')
})

test('detect skips a scan fresher than the rescan window', async () => {
  await seedScan('detect-fresh.example', { scannedAt: Date.now() })
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'detect-fresh.example', reason: 'firehose' }, { publish: publisher })

  assert.deepEqual(sent, [])
})

test('detect rescans a fresh row when the reason is rescan', async () => {
  await seedScan('detect-rescan.example', { scannedAt: 500 })
  pages['https://detect-rescan.example/'] = { html: NUXT_HTML }
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'detect-rescan.example', reason: 'rescan' }, { publish: publisher, now: () => 1_000 })
  await handleDetect({ domain: 'detect-rescan.example', reason: 'rescan' }, { publish: publisher, now: () => 2_000 })

  assert.deepEqual(sent.map(s => [s.topic, s.idempotencyKey]), [
    ['capture', 'capture:detect-rescan.example@1000'],
    ['capture', 'capture:detect-rescan.example@2000'],
  ])
})

test('capture persists the screenshot result and publishes notify', async () => {
  const scannedAt = Date.now()
  await seedScan('capture.example', { scannedAt })
  const { publisher, sent } = recordingPublisher()

  await handleCapture(
    { domain: 'capture.example', scannedAt, finalUrl: 'https://capture.example/', candidateOgImage: null },
    { publish: publisher },
  )

  const scan = await store.getScan('capture.example')
  assert.match(scan?.screenshot_key ?? '', /^screenshots\/capture\.example\/\d+\.jpg$/)
  assert.equal(scan?.nsfw_label, 'safe')
  assert.equal(scan?.alt_text, VERDICT.altText)
  assert.equal(scan?.vision_model, config.visionModel)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.topic, 'notify')
  assert.deepEqual(sent[0]!.message, { domain: 'capture.example' })
  assert.match(sent[0]!.idempotencyKey, /^notify:capture\.example:\d+$/)
})

test('notify writes a sink row once across two deliveries and posts nowhere', async () => {
  await seedScan('notify-once.example', { scannedAt: Date.now() })

  await handleNotify({ domain: 'notify-once.example' })
  await handleNotify({ domain: 'notify-once.example' })

  assert.equal(net.blueskyPosts, 0)
  assert.equal(net.discord, 0)
  const rows = await db.query('SELECT 1 FROM notifications WHERE domain = $1', ['notify-once.example'])
  assert.equal(rows.length, 1)
})

test('notify ignores a domain that is not Nuxt', async () => {
  await seedScan('notify-plain.example', { isNuxt: false, scannedAt: Date.now() })

  await handleNotify({ domain: 'notify-plain.example' })

  assert.equal((await db.query('SELECT 1 FROM notifications WHERE domain = $1', ['notify-plain.example'])).length, 0)
})

test('reply answers an @-mention from a fresh scan without publishing detection', async () => {
  await seedScan('reply-fresh.example', { scannedAt: Date.now() })
  const { publisher, sent } = recordingPublisher()

  await handleReply(replyMessage('reply-fresh.example', 'fresh'), { publish: publisher })

  assert.equal(net.blueskyPosts, 1)
  assert.equal(blueskyRecords[0]!.text, 'reply-fresh.example is built with Nuxt v4.3.0.')
  assert.deepEqual(sent, [])
  assert.equal(await store.hasReplied('at://did:plc:alice/app.bsky.feed.post/fresh', 'reply-fresh.example'), true)
})

test('reply records a request and the scan flushes it after detection and capture', async () => {
  await seedScan('reply-stale.example', { scannedAt: Date.now() - 2 * 24 * 60 * 60 * 1000 })
  pages['https://reply-stale.example/'] = { html: NUXT_HTML }
  const { publisher, sent } = recordingPublisher()

  await handleReply(replyMessage('reply-stale.example', 'stale'), { publish: publisher })

  assert.equal(net.blueskyPosts, 0)
  assert.equal(sent.length, 1)
  assert.equal(sent[0]!.topic, 'detect')
  assert.deepEqual(sent[0]!.message, { domain: 'reply-stale.example', reason: 'reply' })
  assert.match(sent[0]!.idempotencyKey, /^detect:reply:reply-stale\.example$/)
  assert.equal(await store.hasReplied('at://did:plc:alice/app.bsky.feed.post/stale', 'reply-stale.example'), false)

  await handleDetect(sent[0]!.message as Messages['detect'], { publish: publisher })
  assert.equal(sent[1]!.topic, 'capture')

  await handleCapture(sent[1]!.message as Messages['capture'], { publish: publisher })
  assert.equal(sent[2]!.topic, 'notify')
  assert.equal(net.blueskyPosts, 1)
  assert.equal(await store.hasReplied('at://did:plc:alice/app.bsky.feed.post/stale', 'reply-stale.example'), true)
})

test('a fresh scan short-circuits reply detection but still flushes the pending request', async () => {
  const domain = 'reply-race.example'
  await seedScan(domain, { scannedAt: Date.now() - 2 * 24 * 60 * 60 * 1000 })
  const { publisher } = recordingPublisher()

  await handleReply(replyMessage(domain, 'race'), { publish: publisher })
  assert.equal(net.blueskyPosts, 0)

  await seedScan(domain, { scannedAt: Date.now() })
  await handleDetect({ domain, reason: 'reply' }, { publish: publisher })

  assert.equal(net.blueskyPosts, 1)
  assert.equal(await store.hasReplied('at://did:plc:alice/app.bsky.feed.post/race', domain), true)
})

async function pendingReply(domain: string, suffix: string): Promise<BlueskyReplyMessage> {
  const message = replyMessage(domain, suffix)
  await store.recordReplyRequest(message)
  return message
}

test('two overlapping flushes of the same domain post the reply once', async () => {
  const domain = 'reply-overlap.example'
  await seedScan(domain, { scannedAt: Date.now() })
  const message = await pendingReply(domain, 'overlap')

  await Promise.all([flushPendingReplies(domain), flushPendingReplies(domain)])

  assert.equal(net.blueskyPosts, 1)
  assert.equal(await store.hasReplied(message.postUri, domain), true)
})

test('a failed reply releases its claim so the next flush sends it', async () => {
  const domain = 'reply-retry.example'
  await seedScan(domain, { scannedAt: Date.now() })
  const message = await pendingReply(domain, 'retry')

  failing.bluesky = true
  await flushPendingReplies(domain)
  assert.equal(await store.hasReplied(message.postUri, domain), false)

  failing.bluesky = false
  await flushPendingReplies(domain)
  assert.equal(net.blueskyPosts, 1)
  assert.equal(await store.hasReplied(message.postUri, domain), true)
})

test('the reply sweep answers a request whose flush failed and that no scan flushes again', async () => {
  const domain = 'reply-stranded.example'
  await seedScan(domain, { scannedAt: Date.now() })
  const message = await pendingReply(domain, 'stranded')
  failing.bluesky = true
  await flushPendingReplies(domain)
  failing.bluesky = false

  const { publisher } = recordingPublisher()
  assert.equal((await sweepPendingReplies(publisher, Date.now())).sent, 0)
  const later = Date.now() + REPLY_SWEEP_MIN_AGE_MS + 1
  assert.equal((await sweepPendingReplies(publisher, later)).sent, 1)
  assert.equal(net.blueskyPosts, 1)
  assert.equal(await store.hasReplied(message.postUri, domain), true)
})

test('the reply sweep publishes detection again for a request that has no fresh scan', async () => {
  const domain = 'reply-unscanned.example'
  await pendingReply(domain, 'unscanned')
  const { publisher, sent } = recordingPublisher()
  await sweepPendingReplies(publisher, Date.now() + REPLY_SWEEP_MIN_AGE_MS + 1)
  assert.deepEqual(sent.filter(s => s.message.domain === domain).map(s => [s.topic, s.message]), [['detect', { domain, reason: 'reply' }]])
  assert.equal(net.blueskyPosts, 0)
})

test('the reply sweep ends a request that waited too long, even when a fresh scan exists', async () => {
  const domain = 'reply-expired.example'
  await seedScan(domain, { scannedAt: Date.now() })
  const message = await pendingReply(domain, 'expired')
  await db.query('UPDATE reply_requests SET requested_at = $1 WHERE message_id = $2', [Date.now() - REPLY_MAX_AGE_MS - 1, message.postUri])
  const { publisher } = recordingPublisher()
  assert.ok((await sweepPendingReplies(publisher, Date.now())).expired >= 1)
  const row = await db.one<{ status: string }>('SELECT status FROM reply_requests WHERE message_id = $1', [message.postUri])
  assert.equal(row?.status, 'failed')
  assert.equal(net.blueskyPosts, 0)
})

test('a reply that keeps failing ends as failed after the attempt cap', async () => {
  const domain = 'reply-dead.example'
  await seedScan(domain, { scannedAt: Date.now() })
  const message = await pendingReply(domain, 'dead')
  failing.bluesky = true
  for (let i = 0; i < REPLY_MAX_ATTEMPTS + 2; i++) await flushPendingReplies(domain)
  failing.bluesky = false

  const row = await db.one<{ status: string, attempts: number }>('SELECT status, attempts FROM reply_requests WHERE message_id = $1', [message.postUri])
  assert.deepEqual(row, { status: 'failed', attempts: REPLY_MAX_ATTEMPTS })
  await sweepPendingReplies(recordingPublisher().publisher, Date.now() + REPLY_SWEEP_MIN_AGE_MS + 1)
  assert.equal(net.blueskyPosts, 0)
})

test('duplicate detect delivery does not repeat the publish', async () => {
  pages['https://dup-detect.example/'] = { html: NUXT_HTML }
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'dup-detect.example', reason: 'firehose' }, { publish: publisher })
  await handleDetect({ domain: 'dup-detect.example', reason: 'firehose' }, { publish: publisher })

  assert.deepEqual(sent.map(s => s.topic), ['capture'])
})

test('duplicate capture delivery captures once and notifications post once', async () => {
  const scannedAt = Date.now()
  await seedScan('dup-capture.example', { scannedAt })
  const { publisher, sent } = recordingPublisher()
  const message: Messages['capture'] = {
    domain: 'dup-capture.example',
    scannedAt,
    finalUrl: 'https://dup-capture.example/',
    candidateOgImage: null,
  }
  const now = Date.now()
  await handleCapture(message, { publish: publisher, now: () => now })
  await handleCapture(message, { publish: publisher, now: () => now })

  assert.equal(hub.browserRuns.length, 1)
  assert.deepEqual(sent.map(s => s.topic), ['notify'])

  await handleNotify({ domain: 'dup-capture.example' })
  await handleNotify({ domain: 'dup-capture.example' })
  assert.equal(net.discord, 0)
  assert.equal(net.blueskyPosts, 0)
  const rows = await db.query('SELECT 1 FROM notifications WHERE domain = $1', ['dup-capture.example'])
  assert.equal(rows.length, 1)
})

test('a capture refused by the vision budget keeps the stored screenshot', async () => {
  const scannedAt = Date.now() - 1000
  await seedScan('budget-capture.example', { scannedAt })
  const { publisher } = recordingPublisher()
  const message: Messages['capture'] = { domain: 'budget-capture.example', scannedAt, finalUrl: 'https://budget-capture.example/', candidateOgImage: null }
  await handleCapture(message, { publish: publisher })
  const stored = (await store.getScan('budget-capture.example'))?.screenshot_key

  // A new detection makes the scan due another capture, and today's vision budget is spent.
  await seedScan('budget-capture.example', { scannedAt: scannedAt + 60_000 })
  const day = Math.floor(Date.now() / 86_400_000) * 86_400_000
  await db.query(`INSERT INTO budgets (name, window_start, used) VALUES ('vision', $1, 1000000) ON CONFLICT (name, window_start) DO UPDATE SET used = 1000000`, [day])
  try {
    await assert.rejects(handleCapture({ ...message, scannedAt: scannedAt + 60_000 }, { publish: publisher }), /budget is spent/)
  }
  finally {
    await db.query(`DELETE FROM budgets WHERE name = 'vision'`)
  }

  const scan = await store.getScan('budget-capture.example')
  assert.ok(stored)
  assert.equal(scan?.screenshot_key, stored)
  assert.equal(scan?.nsfw_label, 'safe')
})

test('a transient capture failure throws, the last attempt stores it, and a good capture clears the error', async () => {
  const scannedAt = Date.now() - 1000
  await seedScan('retry-capture.example', { scannedAt })
  const { publisher } = recordingPublisher()
  const message: Messages['capture'] = { domain: 'retry-capture.example', scannedAt, finalUrl: 'https://retry-capture.example/', candidateOgImage: null, notify: false }
  hub.setBrowser('capture', () => { throw new Error('timeout') })
  await assert.rejects(handleCapture(message, { publish: publisher }), /timeout/)
  assert.equal((await store.getScan('retry-capture.example'))?.captured_at, null)

  await handleCapture(message, { publish: publisher, lastAttempt: true })
  const failed = await store.getScan('retry-capture.example')
  assert.ok(failed?.captured_at)
  assert.match(failed?.error ?? '', /timeout/)

  hub.setBrowser('capture', () => SHOT)
  await handleCapture({ ...message, recapture: true }, { publish: publisher })
  const captured = await store.getScan('retry-capture.example')
  assert.equal(captured?.error, null)
  assert.ok(captured?.screenshot_key)
})

test('duplicate reply delivery records one request and reuses the detection key', async () => {
  const { publisher, sent } = recordingPublisher()
  const message = replyMessage('dup-reply.example', 'dup')
  const now = Date.now()

  await handleReply(message, { publish: publisher, now: () => now })
  await handleReply(message, { publish: publisher, now: () => now })

  assert.deepEqual(sent.map(s => s.topic), ['detect', 'detect'])
  assert.equal(sent[0]!.idempotencyKey, sent[1]!.idempotencyKey)
  const rows = await db.query<{ message_id: string }>(
    'SELECT message_id FROM reply_requests WHERE domain = $1',
    ['dup-reply.example'],
  )
  assert.equal(rows.length, 1)
})

test('idempotency keys differ across topics, reasons, redirect chains and domains', () => {
  const now = Date.UTC(2026, 11, 4, 10, 0, 0)
  const message: Messages['detect'] = { domain: 'keys.example', reason: 'firehose' }
  const other: Messages['detect'] = { domain: 'other.example', reason: 'firehose' }

  assert.equal(idempotencyKey('detect', message), 'detect:firehose:keys.example')
  assert.equal(idempotencyKey('detect', message, now), `detect:firehose:keys.example:${now}`)
  assert.notEqual(idempotencyKey('detect', message), idempotencyKey('detect', { domain: 'keys.example', reason: 'reply' }))
  assert.notEqual(idempotencyKey('detect', message), idempotencyKey('detect', { domain: 'keys.example', reason: 'submit' }))
  assert.notEqual(idempotencyKey('detect', message), idempotencyKey('detect', other))
  assert.notEqual(idempotencyKey('detect', message), idempotencyKey('notify', { domain: 'keys.example' }))

  const viaA: Messages['detect'] = { domain: 'keys.example', reason: 'redirect', via: ['a.example'] }
  const viaB: Messages['detect'] = { domain: 'keys.example', reason: 'redirect', via: ['b.example'] }
  assert.equal(idempotencyKey('detect', viaA), 'detect:redirect:a.example>keys.example')
  assert.notEqual(idempotencyKey('detect', viaA), idempotencyKey('detect', viaB))
  assert.equal(idempotencyKey('detect', { domain: 'keys.example', reason: 'firehose', via: [] }), idempotencyKey('detect', message))

  const replyA = replyMessage('keys.example', 'a')
  const replyB = replyMessage('keys.example', 'b')
  assert.equal(idempotencyKey('reply', replyA), `reply:${replyA.postUri}:keys.example`)
  assert.notEqual(idempotencyKey('reply', replyA), idempotencyKey('reply', replyB))
})

test('a mention whose publish fails is left as a pending reply', async () => {
  const message = replyMessage('trigger-down.com', 'down')
  const down: Publisher = { send: async () => { throw new Error('queue unavailable') } }
  const mention = {
    uri: message.postUri,
    cid: message.postCid,
    author: { did: message.authorDid },
    links: ['https://trigger-down.com/'],
    reply: { root: { uri: message.rootUri, cid: message.rootCid } },
  }

  await assert.rejects(onBlueskyMention(mention, down), /queue unavailable/)

  const pending = await store.pendingRepliesForDomain('trigger-down.com')
  assert.deepEqual(pending.map(row => row.message_id), [message.postUri])
})

test('a firehose batch counts its sightings and detects exactly the stale domains in its transaction', async () => {
  const now = Date.now()
  await seedScan('flush-fresh.example', { scannedAt: now - 500 })
  await seedScan('flush-stale.example', { scannedAt: now - 5000 })
  const { publisher, sent } = recordingPublisher()

  process.env.RESCAN_AFTER_MS = '1000'
  try {
    await recordFirehoseBatch(publisher, new Map([['flush-fresh.example', 2], ['flush-stale.example', 1], ['flush-never.example', 1]]), now)
  }
  finally {
    delete process.env.RESCAN_AFTER_MS
  }

  assert.deepEqual(sent.map(s => s.message.domain as string).sort(), ['flush-never.example', 'flush-stale.example'])
  for (const entry of sent) {
    const message = entry.message as Messages['detect']
    assert.equal(message.reason, 'firehose')
    assert.equal(entry.idempotencyKey, idempotencyKey('detect', message))
    assert.ok(entry.options?.transaction, 'the detection waits for the commit of the counts')
  }
  const fresh = await db.one<{ seen_count: number }>(`SELECT seen_count FROM domains WHERE domain = 'flush-fresh.example'`)
  assert.equal(fresh?.seen_count, 2)
})

test('a failed firehose publish gives its detect budget slot back, and a spent budget refuses', async () => {
  const now = Date.UTC(2026, 0, 2, 3, 4)
  const hour = Math.floor(now / 3_600_000) * 3_600_000
  const down: Publisher = { send: async () => { throw new Error('queue unavailable') } }
  await assert.rejects(publishBudgetedDetect(down, { domain: 'budget-down.example', reason: 'firehose' }, now), /queue unavailable/)
  assert.equal((await db.one<{ used: number }>(`SELECT used FROM budgets WHERE name = 'detect' AND window_start = $1`, [hour]))?.used, 0)

  await db.query(`UPDATE budgets SET used = 60 WHERE name = 'detect' AND window_start = $1`, [hour])
  const { publisher, sent } = recordingPublisher()
  assert.equal(await publishBudgetedDetect(publisher, { domain: 'budget-spent.example', reason: 'firehose' }, now), false)
  assert.equal(sent.length, 0)
})

test('a firehose publish that the queue already holds gives its detect budget slot back', async () => {
  const now = Date.UTC(2026, 0, 2, 3, 4)
  const hour = Math.floor(now / 3_600_000) * 3_600_000
  const { publisher, sent } = recordingPublisher()
  const message: Messages['detect'] = { domain: 'budget-dup.example', reason: 'firehose' }
  assert.equal(await publishBudgetedDetect(publisher, message, now), true)
  assert.equal(await publishBudgetedDetect(publisher, message, now), true)
  assert.equal(sent.length, 2)
  assert.equal((await db.one<{ used: number }>(`SELECT used FROM budgets WHERE name = 'detect' AND window_start = $1`, [hour]))?.used, 1)
})

async function runQueued(sent: Recorded[], publisher: Publisher): Promise<void> {
  for (let i = 0; i < sent.length; i++) {
    const { topic, message } = sent[i]!
    if (topic === 'detect') await handleDetect(message as Messages['detect'], { publish: publisher })
    else if (topic === 'capture') await handleCapture(message as Messages['capture'], { publish: publisher })
  }
}

async function seedRedirect(domain: string, to: string, scannedAt = Date.now()): Promise<void> {
  await db.query(`
    INSERT INTO scans (domain, scanned_at, is_nuxt, confidence, signals, final_url, redirected_to, outcome, http_status)
    VALUES ($1, $2, false, 0, '[]', $3, $4, 'ok', 200)
    ON CONFLICT (domain) DO UPDATE SET scanned_at = excluded.scanned_at, redirected_to = excluded.redirected_to
  `, [domain, scannedAt, `https://${to}/`, to])
}

test('a reply for a redirecting domain is answered once the destination is captured', async () => {
  pages['https://via-source.example/'] = { html: PLAIN_HTML, url: 'https://via-dest.example/' }
  pages['https://via-dest.example/'] = { html: NUXT_HTML }
  const { publisher, sent } = recordingPublisher()
  const message = replyMessage('via-source.example', 'via')

  await handleReply(message, { publish: publisher })
  await runQueued(sent, publisher)

  assert.deepEqual(sent.map(s => [s.topic, s.message]), [
    ['detect', { domain: 'via-source.example', reason: 'reply' }],
    ['detect', { domain: 'via-dest.example', reason: 'reply', via: ['via-source.example'] }],
    ['capture', { domain: 'via-dest.example', scannedAt: (await store.getScan('via-dest.example'))!.scanned_at, finalUrl: 'https://via-dest.example/', candidateOgImage: null, via: ['via-source.example'] }],
    ['notify', { domain: 'via-dest.example' }],
  ])
  assert.match(sent[2]!.idempotencyKey, /^capture:via-source\.example>via-dest\.example@\d+$/)
  assert.equal(net.blueskyPosts, 1)
  assert.equal(blueskyRecords[0]!.text, 'via-source.example redirects to via-dest.example, which is built with Nuxt v4.3.0.')
  assert.equal(blueskyRecords[0]!.card?.uri, 'https://tidepool.example/hits/via-dest.example')
  assert.equal(await store.hasReplied(message.postUri, 'via-source.example'), true)
})

test('a firehose redirect answers replies pending on the source when the destination is not Nuxt', async () => {
  pages['https://via-plain-source.example/'] = { html: PLAIN_HTML, url: 'https://via-plain-dest.example/' }
  pages['https://via-plain-dest.example/'] = { html: PLAIN_HTML }
  const pending = await pendingReply('via-plain-source.example', 'via-plain')
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'via-plain-source.example', reason: 'firehose' }, { publish: publisher })
  assert.equal(net.blueskyPosts, 0)
  await runQueued(sent, publisher)

  assert.deepEqual(sent.map(s => s.message), [{ domain: 'via-plain-dest.example', reason: 'redirect', via: ['via-plain-source.example'] }])
  assert.equal(net.blueskyPosts, 1)
  assert.equal(blueskyRecords[0]!.text, `via-plain-source.example redirects to via-plain-dest.example, which as far as I can tell isn't built with Nuxt.`)
  assert.equal(await store.hasReplied(pending.postUri, 'via-plain-source.example'), true)
})

test('a reply for a redirecting domain is answered from a destination that is fresh in cache', async () => {
  pages['https://via-cached-source.example/'] = { html: PLAIN_HTML, url: 'https://via-cached-dest.example/' }
  const cachedAt = Date.now() - 60_000
  await seedScan('via-cached-dest.example', { scannedAt: cachedAt })
  const { publisher, sent } = recordingPublisher()
  const message = replyMessage('via-cached-source.example', 'via-cached')

  await handleReply(message, { publish: publisher })
  await runQueued(sent, publisher)

  assert.deepEqual(sent.map(s => s.message), [
    { domain: 'via-cached-source.example', reason: 'reply' },
    { domain: 'via-cached-dest.example', reason: 'reply', via: ['via-cached-source.example'] },
  ])
  assert.equal((await store.getScan('via-cached-dest.example'))?.scanned_at, cachedAt)
  assert.equal(net.blueskyPosts, 1)
  assert.equal(blueskyRecords[0]!.text, 'via-cached-source.example redirects to via-cached-dest.example, which is built with Nuxt v4.3.0.')
  assert.equal(blueskyRecords[0]!.card?.uri, 'https://tidepool.example/hits/via-cached-dest.example')
  assert.equal(await store.hasReplied(message.postUri, 'via-cached-source.example'), true)
})

test('a reply for a two-hop redirect chain is answered by the final destination', async () => {
  pages['https://hop-a.example/'] = { html: PLAIN_HTML, url: 'https://hop-b.example/' }
  pages['https://hop-b.example/'] = { html: PLAIN_HTML, url: 'https://hop-c.example/' }
  pages['https://hop-c.example/'] = { html: NUXT_HTML }
  const { publisher, sent } = recordingPublisher()
  const message = replyMessage('hop-a.example', 'hop-a')

  await handleReply(message, { publish: publisher })
  await runQueued(sent, publisher)

  assert.deepEqual(sent.map(s => s.message), [
    { domain: 'hop-a.example', reason: 'reply' },
    { domain: 'hop-c.example', reason: 'reply', via: ['hop-a.example'] },
    { domain: 'hop-c.example', scannedAt: (await store.getScan('hop-c.example'))!.scanned_at, finalUrl: 'https://hop-c.example/', candidateOgImage: null, via: ['hop-a.example'] },
    { domain: 'hop-c.example' },
  ])
  assert.equal(net.blueskyPosts, 1)
  assert.deepEqual(blueskyRecords.map(record => record.text), ['hop-a.example redirects to hop-c.example, which is built with Nuxt v4.3.0.'])
  assert.equal(await store.hasReplied(message.postUri, 'hop-a.example'), true)
})

test('a reply for a cached redirect is answered at once when the destination is fresh too', async () => {
  await seedRedirect('ptr-source.example', 'ptr-dest.example')
  await seedScan('ptr-dest.example', { scannedAt: Date.now() })
  const { publisher, sent } = recordingPublisher()
  const message = replyMessage('ptr-source.example', 'ptr')

  await handleReply(message, { publish: publisher })

  assert.deepEqual(sent, [])
  assert.equal(net.blueskyPosts, 1)
  assert.equal(blueskyRecords[0]!.text, 'ptr-source.example redirects to ptr-dest.example, which is built with Nuxt v4.3.0.')
  assert.equal(await store.hasReplied(message.postUri, 'ptr-source.example'), true)
})

test('a reply for a cached redirect with a stale destination rescans the destination', async () => {
  await seedRedirect('ptr-stale-source.example', 'ptr-stale-dest.example')
  await seedScan('ptr-stale-dest.example', { isNuxt: false, scannedAt: Date.now() - 2 * 24 * 60 * 60 * 1000 })
  pages['https://ptr-stale-dest.example/'] = { html: PLAIN_HTML }
  const { publisher, sent } = recordingPublisher()
  const message = replyMessage('ptr-stale-source.example', 'ptr-stale')

  await handleReply(message, { publish: publisher })
  assert.equal(net.blueskyPosts, 0)
  await runQueued(sent, publisher)

  assert.deepEqual(sent.map(s => s.message), [
    { domain: 'ptr-stale-source.example', reason: 'reply' },
    { domain: 'ptr-stale-dest.example', reason: 'reply', via: ['ptr-stale-source.example'] },
  ])
  assert.equal((await store.getScan('ptr-stale-dest.example'))?.is_nuxt, false)
  assert.equal(net.blueskyPosts, 1)
  assert.equal(await store.hasReplied(message.postUri, 'ptr-stale-source.example'), true)
})

test('a redirect back into its own chain is not followed and answers the chain', async () => {
  pages['https://loop-b.example/'] = { html: PLAIN_HTML, url: 'https://loop-a.example/' }
  const pending = await pendingReply('loop-a.example', 'loop')
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'loop-b.example', reason: 'reply', via: ['loop-a.example'] }, { publish: publisher })

  assert.deepEqual(sent, [])
  assert.equal(blueskyRecords[0]!.text, 'loop-a.example redirects to loop-b.example, which redirects to loop-a.example.')
  assert.equal(await store.hasReplied(pending.postUri, 'loop-a.example'), true)
})

/** Wraps the network stub so a test can read every URL that left the process. */
function recordRequests(): string[] {
  const requested: string[] = []
  const stub = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    requested.push(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    return stub(input, init)
  }) as typeof fetch
  return requested
}

test('a scan that is sent to a private address is stored as blocked and not retried', async () => {
  pages['https://sends-to-metadata.example/'] = { html: PLAIN_HTML, url: 'http://169.254.169.254/latest/meta-data/' }
  const requested = recordRequests()
  const { publisher, sent } = recordingPublisher()

  // The handler returns. A queue only retries a job whose handler throws.
  await handleDetect({ domain: 'sends-to-metadata.example', reason: 'firehose' }, { publish: publisher })

  const scan = await store.getScan('sends-to-metadata.example')
  assert.equal(scan?.outcome, 'blocked')
  assert.equal(scan?.block_signal, 'egress-blocked')
  assert.match(scan?.error ?? '', /169\.254\.169\.254/)
  assert.deepEqual(requested, ['https://sends-to-metadata.example/'])
  assert.deepEqual(sent, [])
})

test('a domain that is a private IP literal is stored as blocked without a request', async () => {
  const requested = recordRequests()
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: '10.0.0.5', reason: 'firehose' }, { publish: publisher })

  assert.equal((await store.getScan('10.0.0.5'))?.outcome, 'blocked')
  assert.deepEqual(requested, [])
  assert.deepEqual(sent, [])
})

const failingPublisher: Publisher = { send: async () => { throw new Error('queue unavailable') } }

test('a reply-triggered detect redelivered after a failed capture publish leaves the reply to the capture', async () => {
  pages['https://outbox-reply.example/'] = { html: NUXT_HTML }
  const pending = await pendingReply('outbox-reply.example', 'outbox-reply')
  const message: Messages['detect'] = { domain: 'outbox-reply.example', reason: 'reply' }

  await assert.rejects(handleDetect(message, { publish: failingPublisher }), /queue unavailable/)
  const { publisher, sent } = recordingPublisher()
  await handleDetect(message, { publish: publisher })

  assert.deepEqual(sent.map(s => s.topic), ['capture'])
  assert.equal(net.blueskyPosts, 0)

  await handleCapture(sent[0]!.message as Messages['capture'], { publish: publisher })
  assert.equal(net.blueskyPosts, 1)
  assert.equal(await store.hasReplied(pending.postUri, 'outbox-reply.example'), true)
})

test('a firehose redirect into a cached destination answers pending replies only from a reply-fresh scan', async () => {
  await seedScan('cached-fresh-dest.example', { scannedAt: Date.now() - 60_000 })
  await seedScan('cached-old-dest.example', { scannedAt: Date.now() - 2 * 24 * 60 * 60 * 1000 })
  const fresh = await pendingReply('cached-fresh-src.example', 'cached-fresh')
  const old = await pendingReply('cached-old-src.example', 'cached-old')
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'cached-fresh-dest.example', reason: 'redirect', via: ['cached-fresh-src.example'] }, { publish: publisher })
  await handleDetect({ domain: 'cached-old-dest.example', reason: 'redirect', via: ['cached-old-src.example'] }, { publish: publisher })

  assert.equal(sent.length, 0)
  assert.equal(net.blueskyPosts, 1)
  assert.equal(await store.hasReplied(fresh.postUri, 'cached-fresh-src.example'), true)
  assert.equal(await store.hasReplied(old.postUri, 'cached-old-src.example'), false)
})

test('a firehose redirect follows a cached redirect to the end of the chain', async () => {
  await seedRedirect('cached-mid.example', 'cached-end.example')
  await seedScan('cached-end.example', { scannedAt: Date.now() })
  const pending = await pendingReply('chain-src.example', 'chain')
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'cached-mid.example', reason: 'redirect', via: ['chain-src.example'] }, { publish: publisher })
  await runQueued(sent, publisher)

  assert.deepEqual(sent.map(s => s.message), [
    { domain: 'cached-end.example', reason: 'redirect', via: ['chain-src.example', 'cached-mid.example'] },
  ])
  assert.equal(blueskyRecords[0]!.text, 'chain-src.example redirects to cached-end.example, which is built with Nuxt v4.3.0.')
  assert.equal(await store.hasReplied(pending.postUri, 'chain-src.example'), true)
})

test('an immediate reply stops at a cached redirect loop or a skipped destination', async () => {
  await seedRedirect('cached-loop-a.example', 'cached-loop-b.example')
  await seedRedirect('cached-loop-b.example', 'cached-loop-a.example')
  await seedRedirect('cached-skip.example', 'bsky.app')
  const { publisher, sent } = recordingPublisher()
  const loop = replyMessage('cached-loop-a.example', 'cached-loop')
  const skip = replyMessage('cached-skip.example', 'cached-skip')

  await handleReply(loop, { publish: publisher })
  await handleReply(skip, { publish: publisher })

  assert.deepEqual(sent, [])
  assert.deepEqual(blueskyRecords.map(record => record.text), [
    'cached-loop-a.example redirects to cached-loop-b.example, which redirects to cached-loop-a.example.',
    'cached-skip.example redirects to bsky.app.',
  ])
  assert.equal(await store.hasReplied(loop.postUri, 'cached-loop-a.example'), true)
  assert.equal(await store.hasReplied(skip.postUri, 'cached-skip.example'), true)
})

test('a redirect to a skipped domain answers replies pending on the source', async () => {
  pages['https://skip-source.example/'] = { html: PLAIN_HTML, url: 'https://bsky.app/profile/someone' }
  const pending = await pendingReply('skip-source.example', 'skip')
  const { publisher, sent } = recordingPublisher()

  await handleDetect({ domain: 'skip-source.example', reason: 'firehose' }, { publish: publisher })

  assert.deepEqual(sent, [])
  assert.equal(blueskyRecords[0]!.text, 'skip-source.example redirects to bsky.app.')
  assert.equal(await store.hasReplied(pending.postUri, 'skip-source.example'), true)
})

test('a reply for a domain that redirects to an unreachable destination says so', async () => {
  await seedRedirect('via-err-source.example', 'via-err-dest.example')
  const mocked = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input instanceof Request ? input.url : input).startsWith('https://via-err-dest.example/')) throw new Error('getaddrinfo ENOTFOUND')
    return mocked(input, init)
  }) as typeof fetch
  const { publisher, sent } = recordingPublisher()
  const message = replyMessage('via-err-source.example', 'via-err')

  await handleReply(message, { publish: publisher })
  await runQueued(sent, publisher)

  assert.ok((await store.getScan('via-err-dest.example'))?.error)
  assert.equal(blueskyRecords[0]!.text, `via-err-source.example redirects to via-err-dest.example, which I couldn't reach to check.`)
  assert.equal(await store.hasReplied(message.postUri, 'via-err-source.example'), true)
})
