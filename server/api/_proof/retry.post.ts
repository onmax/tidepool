import { randomUUID } from 'node:crypto'
import { createError, defineEventHandler } from 'nuxt/server'
import { dynamicQueue } from 'vite-hub/queue'

// Check D: one job that retries itself once after 20 s. Read the result at `/api/_proof/result`.
export default defineEventHandler(async () => {
  const id = randomUUID()
  const [error] = await dynamicQueue.send('proof', { id, kind: 'retry' })
  if (error) throw createError({ status: 502, message: error.message })
  return { id }
})
