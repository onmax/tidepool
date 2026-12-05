import { defineQueue } from 'vite-hub/queue'
import { handleCapture, type Messages } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'

// TODO(V4): `concurrency` is not supported on Vercel yet.
export default defineQueue<Messages['capture']>({
  concurrency: 2,
  retries: { limit: 9, delay: '5s', backoff: 'exponential' },
  handler: ({ payload }) => handleCapture(payload, { publish }),
})
