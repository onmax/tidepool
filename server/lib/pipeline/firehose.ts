import type { QueueSendStatus } from 'vite-hub/queue'
import { config } from '../config.ts'
import { addSightings, claimBudget, currentQueueTransaction, releaseBudget, withTransaction } from '../store.ts'
import { job } from './keys.ts'
import type { Messages, PublishOptions, Publisher } from './types.ts'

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
export async function publishBudgetedDetect(publish: Publisher, message: Messages['detect'], now: number, once?: number, options?: PublishOptions): Promise<boolean> {
  if (!await claimDetect(message.reason, now)) return false
  let status: QueueSendStatus
  try {
    status = await publish.send(job('detect', message, once), options)
  }
  catch (err) {
    await releaseDetect(now)
    throw err
  }
  if (status === 'duplicate') await releaseDetect(now)
  return true
}

/**
 * Stores one firehose batch: adds the sightings of each domain, and sends a detection for each
 * domain that is due a scan while the hourly budget has room. One transaction holds the counts
 * and the Queue outbox, so a batch that fails leaves nothing, and the Channel reads it again.
 */
export function recordFirehoseBatch(publish: Publisher, counts: Map<string, number>, now: number): Promise<void> {
  if (counts.size === 0) return Promise.resolve()
  return withTransaction(async () => {
    const transaction = currentQueueTransaction()
    for (const domain of await addSightings(counts, now, now - config.rescanAfterMs)) {
      if (!await publishBudgetedDetect(publish, { domain, reason: 'firehose' }, now, undefined, { transaction })) return
    }
  })
}
