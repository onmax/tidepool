import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createTestDb } from '../../test/test-db.ts'
import { claimBudget, releaseBudget, setDb } from './store.ts'

const db = await createTestDb()
setDb(db)
after(() => db.close())

test('a budget allows its limit in one window and then refuses', async () => {
  const now = Date.UTC(2026, 11, 5, 10, 15)
  const results = []
  for (let i = 0; i < 4; i++) results.push(await claimBudget('t1', 3, 3_600_000, now))
  assert.deepEqual(results, [true, true, true, false])
})

test('the next window starts a fresh count', async () => {
  const now = Date.UTC(2026, 11, 5, 10, 15)
  for (let i = 0; i < 2; i++) await claimBudget('t2', 2, 3_600_000, now)
  assert.equal(await claimBudget('t2', 2, 3_600_000, now), false)
  assert.equal(await claimBudget('t2', 2, 3_600_000, now + 3_600_000), true)
})

test('budgets with different names count apart', async () => {
  const now = Date.UTC(2026, 11, 5, 10, 15)
  assert.equal(await claimBudget('t3a', 1, 3_600_000, now), true)
  assert.equal(await claimBudget('t3b', 1, 3_600_000, now), true)
})

test('a released use frees its slot in the same window', async () => {
  const now = Date.UTC(2026, 11, 5, 10, 15)
  assert.equal(await claimBudget('t4', 1, 3_600_000, now), true)
  assert.equal(await claimBudget('t4', 1, 3_600_000, now), false)
  await releaseBudget('t4', 3_600_000, now)
  assert.equal(await claimBudget('t4', 1, 3_600_000, now), true)
})
