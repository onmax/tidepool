import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { handleDetect, type Publisher } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'
import { recaptureImage } from '../lib/scan/index.ts'
import { getScan, recordRescanImage } from '../lib/store.ts'
import { toDomain } from './lib/domain.ts'

/** Drops notification messages while detection and capture keep running. */
const withoutNotifications: Publisher = {
  send: (topic, message, options) => topic === 'notify' ? Promise.resolve() : publish.send(topic, message, options),
}

export default defineOperation({
  name: 'scans.rescan',
  description: 'Scan one domain again, ignoring how recent its last scan is.',
  section: 'scans',
  kind: 'write',
  input: v.object({
    domain: v.string(),
    screenshotOnly: v.optional(v.boolean(), false),
    noNotify: v.optional(v.boolean(), false),
  }),
  cli: { positional: ['domain'] },
  run: async ({ domain: raw, screenshotOnly, noNotify }) => {
    const domain = toDomain(raw)
    if (screenshotOnly) {
      const existing = await getScan(domain)
      if (!existing?.is_nuxt) return { domain, ok: false, error: 'no confirmed Nuxt hit for this domain' }
      const out = await recaptureImage(domain)
      await recordRescanImage({ domain, ...out })
      return { domain, ok: !out.error, screenshotKey: out.screenshotKey, ogImageKey: out.ogImageKey, error: out.error }
    }
    await handleDetect({ domain, reason: 'rescan' }, { publish: noNotify ? withoutNotifications : publish })
    const stored = await getScan(domain)
    return {
      domain,
      ok: !stored?.error,
      isNuxt: stored?.is_nuxt === 1,
      nuxtVersion: stored?.nuxt_version ?? null,
      confidence: stored?.confidence ?? 0,
      error: stored?.error ?? null,
    }
  },
})
