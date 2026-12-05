import { defineQueue } from 'vite-hub/queue'
import { setMeta } from '../lib/db/meta.ts'
import { db } from '../lib/db/vitehub.ts'

/** A proof job. `retry` asks for one retry after 20 s. `sleep` holds a slot for 5 s. */
export interface ProofMessage { id: string, kind: 'retry' | 'sleep', n?: number }

// Behind the access token, with the `/api/_proof` routes. Each job writes a `meta` row, so the
// result is readable from the database on any host.
export default defineQueue<ProofMessage>({
  concurrency: 2,
  retries: { limit: 3, delay: '5s', backoff: 'exponential', maxDelay: '5m' },
  handler: async (job) => {
    const { id, kind, n = 0 } = job.payload
    const start = Date.now()
    if (kind === 'retry') {
      await setMeta(db, `proof:${id}:${job.attempts}`, JSON.stringify({ at: start }))
      if (job.attempts === 1) return job.retry({ delay: 20 })
      return
    }
    await new Promise(resolve => setTimeout(resolve, 5_000))
    await setMeta(db, `proof:${id}:${n}`, JSON.stringify({ start, end: Date.now() }))
  },
})
