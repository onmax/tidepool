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

test('int8 comes back as a string unless the query casts it', async () => {
  await db.query(
    'INSERT INTO domains (domain, first_seen_at, last_seen_at, seen_count) VALUES ($1, $2, $3, $4)',
    ['count.example', 1, 2, 1],
  )
  const row = await db.one<{ raw: string, c: number }>('SELECT COUNT(*) AS raw, COUNT(*)::int AS c FROM domains')
  assert.deepEqual(row, { raw: '1', c: 1 })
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
