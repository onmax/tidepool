import { defineQueue } from 'vite-hub/queue'
import { handleNotify, RetryLater, type Messages } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'

// The source allowed 200 deliveries. ViteHub caps `limit` at 100.
export default defineQueue<Messages['notify']>({
  concurrency: 1,
  retries: { limit: 100, delay: '5s', backoff: 'exponential', maxDelay: '5m' },
  handler: async (job) => {
    try {
      await handleNotify(job.payload, { publish })
    }
    catch (error) {
      // No Bluesky slot is due yet: run again when it is, without an error.
      if (error instanceof RetryLater) return job.retry({ delay: error.afterSeconds })
      throw error
    }
  },
})
