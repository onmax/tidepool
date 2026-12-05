import { randomUUID } from 'node:crypto'
import { createError, defineEventHandler } from 'nuxt/server'
import { dynamicQueue } from 'vite-hub/queue'

// Check F: the same job twice with one idempotency key. Only one run may write its row.
export default defineEventHandler(async () => {
  const id = randomUUID()
  for (let n = 0; n < 2; n++) {
    const [error] = await dynamicQueue.send('proof', { id, kind: 'sleep', n }, { idempotencyKey: `proof:${id}` })
    if (error) throw createError({ status: 502, message: error.message })
  }
  return { id }
})
