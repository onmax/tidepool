import { type QueueEnqueueOptions, useQueue } from 'vite-hub/queue'
import { DEDUPE_WINDOW } from './pipeline/keys.ts'
import type { Job, Publisher } from './pipeline/index.ts'

/** Sends a pipeline job on the queue named after its topic. */
export const publish: Publisher = {
  async send(next, { transaction } = {}) {
    // The outbox of a transaction holds the key while its row exists, and takes no `dedupeFor`.
    const options: QueueEnqueueOptions = transaction
      ? { idempotencyKey: next.idempotencyKey, transaction }
      : { idempotencyKey: next.idempotencyKey, dedupeFor: DEDUPE_WINDOW }
    const [error, result] = await sendJob(next, options)
    if (error) throw error
    return result.status
  },
}

function sendJob(next: Job, options: QueueEnqueueOptions) {
  switch (next.topic) {
    case 'detect': return useQueue('detect').send(next.message, options)
    case 'capture': return useQueue('capture').send(next.message, options)
    case 'notify': return useQueue('notify').send(next.message, options)
    case 'reply': return useQueue('reply').send(next.message, options)
  }
}
