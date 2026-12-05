import { randomUUID } from 'node:crypto'
import { createError, defineEventHandler } from 'nuxt/server'
import { dynamicQueue } from 'vite-hub/queue'

// Check E: 8 jobs that sleep 5 s each, for a queue with `concurrency: 2`.
export default defineEventHandler(async () => {
  const id = randomUUID()
  for (let n = 0; n < 8; n++) {
    const [error] = await dynamicQueue.send('proof', { id, kind: 'sleep', n })
    if (error) throw createError({ status: 502, message: error.message })
  }
  return { id }
})
