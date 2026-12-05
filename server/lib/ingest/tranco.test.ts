import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseTrancoCsv } from './tranco.ts'

const CSV = '1,nothing.example\n2,matched.example\n3,www.matched.example\n4,UPPER.example\n\ngarbage\n5,'

test('parsing keeps usable rows and lowercases the domain', () => {
  assert.deepEqual([...parseTrancoCsv(CSV)], [
    { domain: 'nothing.example', rank: 1 },
    { domain: 'matched.example', rank: 2 },
    { domain: 'www.matched.example', rank: 3 },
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
