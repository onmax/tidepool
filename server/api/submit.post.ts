import { createError, defineEventHandler, readBody } from 'nuxt/server'
import { requireRateLimit } from 'vite-hub/rate-limit'
import type { SubmitResult } from '#shared/api'
import { getScan, recordDomainSeen } from '../lib/store.ts'
import { decideSubmit, type SubmitDecision } from '../lib/submit.ts'
import { publish } from '../lib/publish.ts'

interface SubmitBody { url?: unknown }

export default defineEventHandler(async (event): Promise<SubmitResult> => {
  await requireRateLimit(event, 'submit', { limit: 5, window: '1m' })

  const body = await readBody<SubmitBody>(event).catch(() => null)
  const url = body && typeof body.url === 'string' ? body.url.trim() : ''
  if (!url) throw createError({ status: 400, statusText: 'Bad Request', message: 'missing url' })
  if (url.length > 512) throw createError({ status: 400, statusText: 'Bad Request', message: 'url too long' })

  // Cheap pre-check so obviously-bad input fails fast. `decideSubmit` re-runs the full
  // canonical/skip logic via tldts.
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`
  let parsed: URL
  try { parsed = new URL(candidate) }
  catch { throw createError({ status: 400, statusText: 'Bad Request', message: 'invalid url' }) }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw createError({ status: 400, statusText: 'Bad Request', message: 'only http(s) urls are supported' })
  }

  let decision: SubmitDecision
  try {
    decision = await decideSubmit(candidate, { publish, getScan, recordDomainSeen })
  }
  catch (err) {
    console.error('[submit] could not queue', err)
    throw createError({ status: 502, statusText: 'Bad Gateway', message: 'could not queue the scan' })
  }

  const payload = decision.body
  if (!payload.ok) {
    throw createError({ status: decision.status, statusText: 'Submit Failed', message: payload.error })
  }

  return {
    ok: true as const,
    domain: payload.domain,
    status: payload.status,
    isNuxt: payload.isNuxt,
    scannedAt: payload.scannedAt,
  }
})
