import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createTestDb } from '../../test/test-db.ts'
import { countedCursor, FirehoseBatcher } from './firehose-batcher.ts'
import type { Db } from './db/client.ts'

const NOW = 1_760_000_000_000

let db: Db
const savedCursors: number[] = []

before(async () => {
  db = await createTestDb()
})

after(async () => {
  await db.close()
})

function makeBatcher(db: Db, enqueued: string[], now = NOW): FirehoseBatcher {
  const batcher = new FirehoseBatcher({
    db,
    flushMs: 60_000,
    rescanAfterMs: 1000,
    counted: null,
    enqueue: (domain) => {
      enqueued.push(domain)
      return true
    },
    saveCursor: async (cursor) => { savedCursors.push(cursor) },
    now: () => now,
  })
  return batcher
}

test('repeat sightings in one window collapse into one upsert that adds the count', async () => {
  const enqueued: string[] = []
  const batcher = makeBatcher(db, enqueued)
  batcher.record('repeat.example')
  batcher.record('repeat.example')
  batcher.record('repeat.example')
  batcher.record('other.example')
  await batcher.flush()
  batcher.stop()

  const rows = await db.query<{ domain: string, seen_count: number, first_seen_at: number, last_seen_at: number }>(
    'SELECT domain, seen_count, first_seen_at::float8 AS first_seen_at, last_seen_at::float8 AS last_seen_at FROM domains ORDER BY domain',
  )
  assert.deepEqual(rows, [
    { domain: 'other.example', seen_count: 1, first_seen_at: NOW, last_seen_at: NOW },
    { domain: 'repeat.example', seen_count: 3, first_seen_at: NOW, last_seen_at: NOW },
  ])
  assert.deepEqual(enqueued.sort(), ['other.example', 'repeat.example'])
})

test('a later flush adds to the existing count and only moves last_seen_at', async () => {
  const enqueued: string[] = []
  const first = makeBatcher(db, enqueued)
  first.record('later.example')
  await first.flush()
  first.stop()

  const second = makeBatcher(db, enqueued, NOW + 500)
  second.record('later.example')
  await second.flush()
  second.stop()

  const row = await db.one<{ seen_count: number, first_seen_at: number, last_seen_at: number }>(
    'SELECT seen_count, first_seen_at::float8 AS first_seen_at, last_seen_at::float8 AS last_seen_at FROM domains WHERE domain = $1',
    ['later.example'],
  )
  assert.deepEqual(row, { seen_count: 2, first_seen_at: NOW, last_seen_at: NOW + 500 })
})

test('only domains with no scan, or a scan older than the rescan window, are enqueued', async () => {
  await db.query(
    'INSERT INTO scans (domain, scanned_at, is_nuxt, confidence, signals) VALUES ($1, $2, false, 0, $3)',
    ['fresh.example', NOW - 500, '[]'],
  )
  await db.query(
    'INSERT INTO scans (domain, scanned_at, is_nuxt, confidence, signals) VALUES ($1, $2, false, 0, $3)',
    ['stale.example', NOW - 5000, '[]'],
  )
  const enqueued: string[] = []
  const batcher = makeBatcher(db, enqueued)
  batcher.record('fresh.example')
  batcher.record('stale.example')
  batcher.record('never-scanned.example')
  await batcher.flush()
  batcher.stop()

  assert.deepEqual(enqueued.sort(), ['never-scanned.example', 'stale.example'])
})

test('the latest event timestamp becomes the stored cursor', async () => {
  const batcher = makeBatcher(db, [])
  batcher.record('cursor.example', 1_000)
  batcher.record('cursor.example', 9_000)
  batcher.record('cursor.example', 5_000)
  await batcher.flush()
  batcher.stop()

  assert.equal(batcher.latestCursor(), 9_000)
  assert.equal(savedCursors.at(-1), 9_000)
})

test('an empty window writes nothing', async () => {
  let queries = 0
  const countingDb: Db = {
    query: async (sql, params) => {
      queries++
      return db.query(sql, params)
    },
    one: (sql, params) => db.one(sql, params),
    exec: sql => db.exec(sql),
    transaction: fn => fn(countingDb),
    close: async () => {},
  }

  const enqueued: string[] = []
  const batcher = makeBatcher(countingDb, enqueued)
  await batcher.flush()
  batcher.stop()

  assert.equal(queries, 0)
  assert.deepEqual(enqueued, [])
  assert.equal(savedCursors.at(-1), 9_000)
})

test('a flush in progress is not overlapped, and work recorded meanwhile waits', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const writes: unknown[][] = []
  const gatedDb: Db = {
    query: async (sql, params) => {
      if (sql.includes('INSERT INTO domains')) {
        writes.push(params ?? [])
        await gate
      }
      return db.query(sql, params)
    },
    one: (sql, params) => db.one(sql, params),
    exec: sql => db.exec(sql),
    transaction: fn => fn(gatedDb),
    close: async () => {},
  }

  const enqueued: string[] = []
  const batcher = makeBatcher(gatedDb, enqueued)
  batcher.record('first.example')
  const first = batcher.flush()
  batcher.record('second.example')
  void batcher.flush()

  assert.equal(writes.length, 1)
  assert.equal(batcher.pending, 1)

  release()
  await first
  assert.equal(writes.length, 1)
  assert.deepEqual(enqueued, ['first.example'])

  await batcher.flush()
  batcher.stop()
  assert.equal(writes.length, 2)
  assert.deepEqual(enqueued, ['first.example', 'second.example'])
})

test('drain waits out an in-flight flush and then writes what arrived meanwhile', async () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = resolve })
  const gatedDb: Db = {
    query: async (sql, params) => {
      if (sql.includes('INSERT INTO domains')) await gate
      return db.query(sql, params)
    },
    one: (sql, params) => db.one(sql, params),
    exec: sql => db.exec(sql),
    transaction: fn => fn(gatedDb),
    close: async () => {},
  }

  const enqueued: string[] = []
  const batcher = makeBatcher(gatedDb, enqueued)
  batcher.record('during-flush.example')
  const started = batcher.flush()
  batcher.record('after-flush.example')
  const drained = batcher.drain()

  release()
  await started
  await drained
  batcher.stop()

  assert.deepEqual(enqueued.sort(), ['after-flush.example', 'during-flush.example'])
  const rows = await db.query<{ domain: string }>(
    'SELECT domain FROM domains WHERE domain IN ($1, $2) ORDER BY domain',
    ['after-flush.example', 'during-flush.example'],
  )
  assert.deepEqual(rows.map(row => row.domain), ['after-flush.example', 'during-flush.example'])
})

test('a failed flush keeps its batch for the next tick', async () => {
  let fail = true
  const flakyDb: Db = {
    query: async (sql, params) => {
      if (fail && sql.includes('INSERT INTO domains')) throw new Error('connection reset')
      return db.query(sql, params)
    },
    one: (sql, params) => db.one(sql, params),
    exec: sql => db.exec(sql),
    transaction: fn => fn(flakyDb),
    close: async () => {},
  }

  const enqueued: string[] = []
  const batcher = makeBatcher(flakyDb, enqueued)
  batcher.record('retry.example')
  await batcher.flush()
  assert.equal(batcher.pending, 1)

  fail = false
  await batcher.flush()
  batcher.stop()

  assert.deepEqual(enqueued, ['retry.example'])
  const row = await db.one<{ seen_count: number }>(
    'SELECT seen_count FROM domains WHERE domain = $1',
    ['retry.example'],
  )
  assert.equal(row!.seen_count, 1)
})

test('a failure after the upsert commits does not count the batch again', async () => {
  let fail = true
  const batcher = new FirehoseBatcher({
    db,
    flushMs: 60_000,
    rescanAfterMs: 1000,
    counted: null,
    saveCursor: async () => {},
    enqueue: () => {
      if (fail) throw new Error('queue unavailable')
      return true
    },
    now: () => NOW,
  })
  batcher.record('committed.example')
  await batcher.flush()
  fail = false
  await batcher.flush()
  batcher.stop()

  const row = await db.one<{ seen_count: number }>('SELECT seen_count FROM domains WHERE domain = $1', ['committed.example'])
  assert.equal(row?.seen_count, 1)
  assert.equal(batcher.pending, 0)
})

test('a failed upsert keeps the batch for the next flush', async () => {
  let fail = true
  const failingDb: Db = {
    query: async (sql, params) => {
      if (fail && sql.includes('INSERT INTO domains')) throw new Error('database unavailable')
      return db.query(sql, params)
    },
    one: (sql, params) => db.one(sql, params),
    exec: sql => db.exec(sql),
    transaction: fn => fn(failingDb),
    close: async () => {},
  }
  const batcher = makeBatcher(failingDb, [])
  batcher.record('retried.example')
  batcher.record('retried.example')
  await batcher.flush()
  assert.equal(batcher.pending, 1)
  fail = false
  await batcher.flush()
  batcher.stop()

  const row = await db.one<{ seen_count: number }>('SELECT seen_count FROM domains WHERE domain = $1', ['retried.example'])
  assert.equal(row?.seen_count, 2)
})

test('the first refused enqueue ends the loop for the flush', async () => {
  const offered: string[] = []
  const batcher = new FirehoseBatcher({
    db,
    flushMs: 60_000,
    rescanAfterMs: 1000,
    counted: null,
    saveCursor: async () => {},
    enqueue: (domain) => {
      offered.push(domain)
      return false
    },
    now: () => NOW,
  })
  batcher.record('refused-a.example')
  batcher.record('refused-b.example')
  await batcher.flush()
  batcher.stop()
  assert.deepEqual(offered, ['refused-a.example'])
})

test('the cursor is saved only after the detections of the batch are handed over', async () => {
  const steps: string[] = []
  const batcher = new FirehoseBatcher({
    db,
    flushMs: 60_000,
    rescanAfterMs: 1000,
    counted: null,
    enqueue: (domain) => { steps.push(`enqueue ${domain}`); return true },
    saveCursor: async (cursor) => { steps.push(`cursor ${cursor}`) },
    now: () => NOW + 10_000_000,
  })
  batcher.record('cursor-order.example', 42)
  await batcher.flush()
  batcher.stop()
  assert.deepEqual(steps, ['enqueue cursor-order.example', 'cursor 42'])
})

test('a failed publish keeps the cursor and offers the domain again on the next flush', async () => {
  let fail = true
  const offered: string[] = []
  const cursors: number[] = []
  const batcher = new FirehoseBatcher({
    db,
    flushMs: 60_000,
    rescanAfterMs: 1000,
    counted: null,
    enqueue: (domain) => {
      offered.push(domain)
      if (fail) throw new Error('queue unavailable')
      return true
    },
    saveCursor: async (cursor) => { cursors.push(cursor) },
    now: () => NOW + 20_000_000,
  })
  batcher.record('publish-retry.example', 77)
  await batcher.flush()
  assert.deepEqual(cursors, [])
  assert.equal(batcher.pending, 1)

  fail = false
  await batcher.flush()
  batcher.stop()
  assert.deepEqual(offered, ['publish-retry.example', 'publish-retry.example'])
  assert.deepEqual(cursors, [77])
  const row = await db.one<{ seen_count: number }>('SELECT seen_count FROM domains WHERE domain = $1', ['publish-retry.example'])
  assert.equal(row?.seen_count, 1)
})

test('after a restart, a replayed event up to the counted mark is offered but not counted again', async () => {
  const first = makeBatcher(db, [], NOW + 30_000_000)
  first.record('replay.example', 500)
  await first.flush()
  first.stop()
  assert.equal(await countedCursor(db), 500)

  const offered: string[] = []
  const restarted = new FirehoseBatcher({
    db,
    flushMs: 60_000,
    rescanAfterMs: 1000,
    counted: await countedCursor(db),
    enqueue: (domain) => { offered.push(domain); return true },
    saveCursor: async () => {},
    now: () => NOW + 30_000_000,
  })
  restarted.record('replay.example', 500)
  restarted.record('replay.example', 501)
  await restarted.flush()
  restarted.stop()
  assert.deepEqual(offered, ['replay.example'])
  const row = await db.one<{ seen_count: number }>('SELECT seen_count FROM domains WHERE domain = $1', ['replay.example'])
  assert.equal(row?.seen_count, 2)
})

test('a failed publish stays pending and holds the cursor while the budget is spent', async () => {
  let mode: 'throw' | 'spent' | 'open' = 'throw'
  const offered: string[] = []
  const cursors: number[] = []
  const batcher = new FirehoseBatcher({
    db,
    flushMs: 60_000,
    rescanAfterMs: 1000,
    counted: null,
    saveCursor: async (cursor) => { cursors.push(cursor) },
    enqueue: (domain) => {
      offered.push(domain)
      if (mode === 'throw') throw new Error('queue unavailable')
      return mode === 'open'
    },
    now: () => NOW,
  })
  batcher.record('spent-kept.example', 10)
  await batcher.flush()
  mode = 'spent'
  batcher.record('spent-new.example', 20)
  await batcher.flush()
  assert.deepEqual(cursors, [])
  assert.equal(batcher.pending, 1)
  mode = 'open'
  await batcher.flush()
  batcher.stop()
  assert.deepEqual(offered, ['spent-kept.example', 'spent-kept.example', 'spent-kept.example'])
  assert.deepEqual(cursors, [20])
})
