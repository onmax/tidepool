import { defineQueue } from 'vite-hub/queue'
import { handleNotify, type Messages } from '../lib/pipeline/index.ts'

export default defineQueue<Messages['notify']>({
  concurrency: 1,
  retries: { limit: 9, delay: '5s', backoff: 'exponential', maxDelay: '5m' },
  handler: ({ payload }) => handleNotify(payload),
})
