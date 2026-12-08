import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isAuthorised } from './access.ts'

test('an unset token never matches', () => {
  assert.equal(isAuthorised('x', undefined), false)
  assert.equal(isAuthorised('', ''), false)
  assert.equal(isAuthorised('secret', 'secret'), true)
  assert.equal(isAuthorised('secreT', 'secret'), false)
})
