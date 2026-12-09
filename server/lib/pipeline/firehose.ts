import { config } from '../config.ts'
import { claimBudget, releaseBudget } from '../store.ts'
import { idempotencyKey } from './keys.ts'
import type { Messages, Publisher } from './types.ts'

const HOUR_MS = 60 * 60 * 1000

/** Counts one detection against `MAX_DETECTS_PER_HOUR`. Returns false when the hour is spent. */
export function claimDetect(now: number): Promise<boolean> {
  return claimBudget('detect', config.maxDetectsPerHour, HOUR_MS, now)
}

/**
 * Publishes `message` when the hourly detect budget (`MAX_DETECTS_PER_HOUR`) has room.
 * Returns false when the budget of the hour is spent. A failed publish gives its slot back
 * and throws.
 */
export async function publishBudgetedDetect(publish: Publisher, message: Messages['detect'], now: number): Promise<boolean> {
  if (!await claimDetect(now)) return false
  try {
    await publish.send('detect', message, { idempotencyKey: idempotencyKey('detect', message, now) })
  }
  catch (err) {
    await releaseBudget('detect', HOUR_MS, now)
    throw err
  }
  return true
}
