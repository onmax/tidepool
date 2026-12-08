import { config } from '../config.ts'
import { errorMessage } from '../errors.ts'
import { log } from '../log.ts'
import { claimBudget, releaseBudget } from '../store.ts'
import { idempotencyKey } from './keys.ts'
import type { Messages, Publisher } from './types.ts'

const HOUR_MS = 60 * 60 * 1000

/**
 * Publishes the detection caused by a firehose sighting of `domain`, at most
 * `MAX_DETECTS_PER_HOUR` in one hour. Returns false when the budget of the hour is spent. A
 * failed publish is logged and gives its budget slot back.
 */
export async function publishFirehoseDetect(publish: Publisher, domain: string, now: number): Promise<boolean> {
  if (!await claimBudget('detect', config.maxDetectsPerHour, HOUR_MS, now)) return false
  const message: Messages['detect'] = { domain, reason: 'firehose' }
  try {
    await publish.send('detect', message, { idempotencyKey: idempotencyKey('detect', message, now) })
  }
  catch (err) {
    log.error(`[firehose] publish failed for ${domain}:`, errorMessage(err))
    await releaseBudget('detect', HOUR_MS, now)
  }
  return true
}
