import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HITS_MAX_PAGE, isCanonicalHitsQuery, parseHitsPage, parseHitsVersion } from './hits-query.ts'

test('the hits page is a whole number from 1 to the cap', () => {
  assert.equal(parseHitsPage('3'), 3)
  assert.equal(parseHitsPage(undefined), 1)
  assert.equal(parseHitsPage('0'), 1)
  assert.equal(parseHitsPage('-2'), 1)
  assert.equal(parseHitsPage('1.5'), 1)
  assert.equal(parseHitsPage('abc'), 1)
  assert.equal(parseHitsPage(['2', '3']), 1)
  assert.equal(parseHitsPage('99999999'), HITS_MAX_PAGE)
  assert.equal(parseHitsPage('1e300'), HITS_MAX_PAGE)
})

test('the hits version filter takes a stored version or unknown', () => {
  assert.equal(parseHitsVersion('3.14.159'), '3.14.159')
  assert.equal(parseHitsVersion('unknown'), 'unknown')
  assert.equal(parseHitsVersion('x'.repeat(5000)), null)
  assert.equal(parseHitsVersion('4.0'), null)
  assert.equal(parseHitsVersion(['4.0.0']), null)
  assert.equal(parseHitsVersion(undefined), null)
})

test('only a canonical hits query may be cached', () => {
  const parsed = { page: '1', version: null, category: null, sort: 'scanned_at', order: 'desc' }
  assert.equal(isCanonicalHitsQuery({ page: '1', version: '', category: '', sort: 'scanned_at', order: 'desc' }, parsed), true)
  assert.equal(isCanonicalHitsQuery({}, parsed), true)
  assert.equal(isCanonicalHitsQuery({ version: 'invented' }, parsed), false)
  assert.equal(isCanonicalHitsQuery({ page: '01' }, parsed), false)
  assert.equal(isCanonicalHitsQuery({ q: 'nuxt' }, parsed), false)
  assert.equal(isCanonicalHitsQuery({ buster: '1' }, parsed), false)
})
