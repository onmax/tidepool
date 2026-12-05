import { defineQueue } from 'vite-hub/queue'
import { handleNotify, type Messages } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'

// The source allowed 200 deliveries. ViteHub caps `limit` at 100.
// TODO(V4): `concurrency` is not supported on Vercel yet.
// TODO(V5): handleNotify throws RetryLater to wait for the next Bluesky slot. Use `job.retry` when ViteHub has it.
export default defineQueue<Messages['notify']>({
  concurrency: 1,
  retries: { limit: 100, delay: '30s', backoff: 'constant' },
  handler: ({ payload }) => handleNotify(payload, { publish }),
})
