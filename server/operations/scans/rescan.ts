import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { handleDetect } from '~~/server/lib/pipeline/index.ts'
import { publish } from '~~/server/lib/publish.ts'
import { isEgressBlocked } from '~~/server/lib/scan/egress.ts'
import { recaptureImage } from '~~/server/lib/scan/index.ts'
import { getScan, recordRescanImage } from '~~/server/lib/store.ts'
import { toDomain } from '~~/server/lib/submit.ts'

export default defineOperation({
  description: 'Scan one domain again, ignoring how recent its last scan is.',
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
      const out = await recaptureImage(domain).catch((error: unknown) => {
        if (isEgressBlocked(error)) return null
        throw error
      })
      if (!out) return { domain, ok: false, error: 'blocked: the site is not on the public internet' }
      await recordRescanImage({ domain, ...out })
      return { domain, ok: !out.error, screenshotKey: out.screenshotKey, ogImageKey: out.ogImageKey, error: out.error }
    }
    await handleDetect({ domain, reason: 'rescan', ...(noNotify ? { notify: false as const } : {}) }, { publish })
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
