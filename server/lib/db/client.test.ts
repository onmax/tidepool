import { test } from 'node:test'
import assert from 'node:assert/strict'
import { setupViteHubTest } from 'vite-hub/test'
import { db } from './vitehub.ts'

setupViteHubTest()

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
