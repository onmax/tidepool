import { test } from 'node:test'
import assert from 'node:assert/strict'
import { zipSync } from 'fflate'
import { parseTrancoCsv, trancoRowsFromZip } from './tranco.ts'

const CSV = '1,nothing.example\n2,matched.example\n3,www.matched.example\n4,UPPER.example\n\ngarbage\n5,'

test('parsing keeps usable rows in the canonical form that scans use', () => {
  assert.deepEqual([...parseTrancoCsv(CSV)], [
    { domain: 'nothing.example', rank: 1 },
    { domain: 'matched.example', rank: 2 },
    { domain: 'matched.example', rank: 3 },
    { domain: 'upper.example', rank: 4 },
  ])
})

test('parsing handles CRLF line endings and an empty input', () => {
  assert.deepEqual([...parseTrancoCsv('1,a.example\r\n2,b.example\r\n')], [
    { domain: 'a.example', rank: 1 },
    { domain: 'b.example', rank: 2 },
  ])
  assert.deepEqual([...parseTrancoCsv('')], [])
})

function streamOf(bytes: Uint8Array, chunkSize: number): ReadableStream<Uint8Array> {
  let offset = 0
  return new ReadableStream({
    pull(controller) {
      if (offset >= bytes.length) return controller.close()
      controller.enqueue(bytes.slice(offset, offset + chunkSize))
      offset += chunkSize
    },
  })
}

const ZIP = zipSync({ 'top-1m.csv': new TextEncoder().encode(Array.from({ length: 2000 }, (_, i) => `${i + 1},site-${i + 1}.example`).join('\n')) })

test('a zipped list streamed in small chunks yields every row', async () => {
  const rows = []
  for await (const row of trancoRowsFromZip(streamOf(ZIP, 7))) rows.push(row)
  assert.equal(rows.length, 2000)
  assert.deepEqual(rows[0], { domain: 'site-1.example', rank: 1 })
  assert.deepEqual(rows.at(-1), { domain: 'site-2000.example', rank: 2000 })
})

test('a truncated archive fails instead of yielding a partial list', async () => {
  await assert.rejects(async () => {
    for await (const _ of trancoRowsFromZip(streamOf(ZIP.slice(0, ZIP.length / 2), 64))) { /* drain */ }
  }, /invalid zip data/)
})
