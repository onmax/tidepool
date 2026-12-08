import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createTestDb } from '../../../test/test-db.ts'
import type { Db } from './client.ts'

let db: Db

before(async () => {
  db = await createTestDb()
})

after(async () => {
  await db.close()
})

test('COUNT(*) comes back as a number, not a string', async () => {
  await db.query(
    'INSERT INTO domains (domain, first_seen_at, last_seen_at, seen_count) VALUES ($1, $2, $3, $4)',
    ['count.example', 1, 2, 1],
  )
  const row = await db.one<{ c: number }>('SELECT COUNT(*) AS c FROM domains')
  assert.equal(typeof row!.c, 'number')
  assert.equal(row!.c, 1)
})

test('NUL bytes are stripped from text parameters, including unnest arrays', async () => {
  await db.query(
    'INSERT INTO domains (domain, first_seen_at, last_seen_at) VALUES ($1, $2, $3)',
    ['nul\0.example', 1, 1],
  )
  await db.query(
    'INSERT INTO domains (domain, first_seen_at, last_seen_at) SELECT * FROM unnest($1::text[], $2::bigint[], $3::bigint[])',
    [['nul-array\0.example'], [1], [1]],
  )
  const rows = await db.query<{ domain: string }>(
    `SELECT domain FROM domains WHERE domain LIKE 'nul%' ORDER BY domain`,
  )
  assert.deepEqual(rows.map(r => r.domain), ['nul-array.example', 'nul.example'])
})

test('bigint columns come back as numbers', async () => {
  const written = 1_760_000_000_123
  await db.query(
    'INSERT INTO domains (domain, first_seen_at, last_seen_at) VALUES ($1, $2, $3)',
    ['bigint.example', written, written],
  )
  const row = await db.one<{ first_seen_at: number, last_seen_at: number }>(
    'SELECT first_seen_at, last_seen_at FROM domains WHERE domain = $1',
    ['bigint.example'],
  )
  assert.equal(typeof row!.first_seen_at, 'number')
  assert.equal(row!.first_seen_at, written)
  assert.equal(row!.last_seen_at, written)
})

test('unnest over a bigint[] yields numbers', async () => {
  const rows = await db.query<{ a: number, b: string }>(
    'SELECT a, b FROM unnest($1::bigint[], $2::text[]) AS u(a, b)',
    [[7], ['x']],
  )
  assert.deepEqual(rows, [{ a: 7, b: 'x' }])
})
