import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAuthorised, isPublicPath } from './access.ts'

test('pages, assets, read APIs and Blob images are public', () => {
  const paths = ['/', '/hits', '/hits/vitehub.dev', '/recent', '/_nuxt/entry.js', '/favicon.svg', '/_vitehub/blob/screenshots/vitehub.dev.jpg', '/api/stats', '/api/recent', '/api/hits', '/api/hits/vitehub.dev']
  for (const path of paths) assert.equal(isPublicPath(path), true, path)
})

test('ViteHub callbacks and Console routes check their own callers', () => {
  for (const path of ['/api/vitehub/queues/vercel/detect', '/api/vitehub/schedules/vercel/outbox', '/_vitehub/console/key', '/_vitehub/site']) {
    assert.equal(isPublicPath(path), true, path)
  }
})

test('the proof routes, other APIs and the submit form need the token', () => {
  const paths = ['/api/_proof/burst', '/api/_proof/retry', '/api/_proof/result', '/api', '/api/other', '/api/submit', '/api/hitsx', '/api/vitehubx', '/_vitehub/forms/submit']
  for (const path of paths) assert.equal(isPublicPath(path), false, path)
})

test('an unset token never matches', () => {
  assert.equal(isAuthorised('x', undefined), false)
  assert.equal(isAuthorised('', ''), false)
  assert.equal(isAuthorised('secret', 'secret'), true)
  assert.equal(isAuthorised('secreT', 'secret'), false)
})
