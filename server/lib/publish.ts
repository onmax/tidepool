import { type QueuePayload, useQueue } from 'vite-hub/queue'
import { DEDUPE_WINDOW } from './pipeline/keys.ts'
import type { Publisher } from './pipeline/index.ts'

/** Sends a pipeline message on the queue named after its topic. */
export const publish: Publisher = {
  async send(topic, message, { idempotencyKey, delaySeconds } = {}) {
    // SAFETY: each queue's payload type is the `Messages` entry of its topic.
    const [error] = await useQueue(topic).send(message as QueuePayload<typeof topic>, {
      idempotencyKey,
      dedupeFor: idempotencyKey ? DEDUPE_WINDOW : undefined,
      delay: delaySeconds ? `${delaySeconds}s` : undefined,
    })
    if (error) throw error
  },
}
