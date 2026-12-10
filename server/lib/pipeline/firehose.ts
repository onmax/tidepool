import type { QueueSendStatus } from 'vite-hub/queue'
import { config } from '../config.ts'
import { claimBudget, releaseBudget } from '../store.ts'
import { job } from './keys.ts'
import type { Messages, Publisher } from './types.ts'

const HOUR_MS = 60 * 60 * 1000

/**
 * Counts one detection against `MAX_DETECTS_PER_HOUR`. Returns false when the hour is spent.
 * Only a submission may use the whole budget. Other detections stop at
 * `MAX_FIREHOSE_DETECTS_PER_HOUR`, so the firehose cannot take the slots of a person.
 */
export function claimDetect(reason: Messages['detect']['reason'], now: number): Promise<boolean> {
  const limit = reason === 'submit'
    ? config.maxDetectsPerHour
    : Math.min(config.maxFirehoseDetectsPerHour, config.maxDetectsPerHour)
  return claimBudget('detect', limit, HOUR_MS, now)
}

/** Gives back the detection that `claimDetect` counted with the same `now`. */
export function releaseDetect(now: number): Promise<void> {
  return releaseBudget('detect', HOUR_MS, now)
}

/**
 * Publishes `message` when the hourly detect budget has room for its reason.
 * Returns false when the budget of the hour is spent. A failed publish gives its slot back
 * and throws, and a duplicate gives it back too.
 */
export async function publishBudgetedDetect(publish: Publisher, message: Messages['detect'], now: number, once?: number): Promise<boolean> {
  if (!await claimDetect(message.reason, now)) return false
  let status: QueueSendStatus
  try {
    status = await publish.send(job('detect', message, once))
  }
  catch (err) {
    await releaseDetect(now)
    throw err
  }
  if (status === 'duplicate') await releaseDetect(now)
  return true
}
