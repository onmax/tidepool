import { defineQueue } from 'vite-hub/queue'
import { handleDetect, type Messages } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'

export default defineQueue<Messages['detect']>({
  concurrency: 8,
  retries: { limit: 9, delay: '5s', backoff: 'exponential', maxDelay: '5m' },
  handler: ({ payload }) => handleDetect(payload, { publish }),
})
