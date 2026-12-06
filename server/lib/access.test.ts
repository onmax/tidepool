import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAuthorised, isPublicPath } from './access.ts'

test('the submit form and the read APIs are public', () => {
  for (const path of ['/_vitehub/forms/submit', '/api/stats', '/api/recent', '/api/hits', '/api/hits/vitehub.dev', '/_nuxt/entry.js', '/_vitehub/blob/a.jpg', '/api/vitehub/queues/vercel/detect', '/api/vitehub/schedules/vercel/outbox']) {
    assert.equal(isPublicPath(path), true, path)
  }
})

test('pages and other routes need the token', () => {
  for (const path of ['/', '/hits', '/api/other', '/api/submit', '/api/hitsx', '/api/vitehubx']) {
    assert.equal(isPublicPath(path), false, path)
  }
})

test('an unset token never matches', () => {
  assert.equal(isAuthorised('x', undefined), false)
  assert.equal(isAuthorised('', ''), false)
  assert.equal(isAuthorised('secret', 'secret'), true)
  assert.equal(isAuthorised('secreT', 'secret'), false)
})
