import { defineQueue } from 'vite-hub/queue'
import { handleDetect, type Messages } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'

// TODO(V4): `concurrency` is not supported on Vercel yet.
// TODO(V5): handlers throw RetryLater. Use `job.retry({ delay })` when ViteHub has it.
export default defineQueue<Messages['detect']>({
  concurrency: 8,
  retries: { limit: 9, delay: '5s', backoff: 'exponential' },
  handler: ({ payload }) => handleDetect(payload, { publish }),
})
