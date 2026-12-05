import { dynamicQueue } from 'vite-hub/queue'
import type { Publisher } from './pipeline/index.ts'

/** Sends a pipeline message on the queue named after its topic. */
export const publish: Publisher = {
  async send(topic, message, { idempotencyKey, delaySeconds } = {}) {
    const [error] = await dynamicQueue.send(topic, message, {
      idempotencyKey,
      delay: delaySeconds ? `${delaySeconds}s` : undefined,
    })
    if (error) throw error
  },
}
