import { config } from '../config.ts'
import { errorMessage } from '../errors.ts'
import { log } from '../log.ts'
import { claimBudget, releaseBudget } from '../store.ts'
import { idempotencyKey } from './keys.ts'
import type { Messages, Publisher } from './types.ts'

const HOUR_MS = 60 * 60 * 1000

/**
 * Publishes `message` when the hourly detect budget (`MAX_DETECTS_PER_HOUR`) has room.
 * Returns false when the budget of the hour is spent. A failed publish gives its slot back
 * and throws.
 */
export async function publishBudgetedDetect(publish: Publisher, message: Messages['detect'], now: number): Promise<boolean> {
  if (!await claimBudget('detect', config.maxDetectsPerHour, HOUR_MS, now)) return false
  try {
    await publish.send('detect', message, { idempotencyKey: idempotencyKey('detect', message, now) })
  }
  catch (err) {
    await releaseBudget('detect', HOUR_MS, now)
    throw err
  }
  return true
}

/**
 * Publishes the detection caused by a firehose sighting of `domain`. Returns false when the
 * budget of the hour is spent. A failed publish is logged, and the next sighting tries again.
 */
export async function publishFirehoseDetect(publish: Publisher, domain: string, now: number): Promise<boolean> {
  try {
    return await publishBudgetedDetect(publish, { domain, reason: 'firehose' }, now)
  }
  catch (err) {
    log.error(`[firehose] publish failed for ${domain}:`, errorMessage(err))
    return true
  }
}
