import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { detectDomain } from '~~/server/lib/scan/index.ts'
import { toDomain } from '~~/server/lib/submit.ts'

export default defineOperation({
  description: 'Run detection on one domain now and show the result. It stores nothing and takes no screenshot.',
  kind: 'read',
  input: v.object({ domain: v.string() }),
  cli: { positional: ['domain'] },
  run: async ({ domain }) => {
    const outcome = await detectDomain(toDomain(domain))
    return {
      domain: outcome.domain,
      isNuxt: outcome.detection.isNuxt,
      confidence: outcome.detection.confidence,
      nuxtVersion: outcome.detection.nuxtVersion,
      signals: outcome.detection.signals,
      finalUrl: outcome.finalUrl,
      title: outcome.title,
      ogImage: outcome.ogImage,
      error: outcome.error,
    }
  },
})
