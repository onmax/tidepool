import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { scanDomain } from '../lib/scan/index.ts'
import { toDomain } from './lib/domain.ts'

export default defineOperation({
  name: 'scans.probe',
  description: 'Scan one domain now and show the result, without storing it.',
  section: 'scans',
  kind: 'read',
  input: v.object({ domain: v.string() }),
  cli: { positional: ['domain'] },
  run: async ({ domain }) => {
    const outcome = await scanDomain(toDomain(domain))
    return {
      domain: outcome.domain,
      isNuxt: outcome.detection.isNuxt,
      confidence: outcome.detection.confidence,
      nuxtVersion: outcome.detection.nuxtVersion,
      signals: outcome.detection.signals,
      finalUrl: outcome.finalUrl,
      title: outcome.title,
      screenshotKey: outcome.screenshotKey,
      ogImageKey: outcome.ogImageKey,
      error: outcome.error,
    }
  },
})
