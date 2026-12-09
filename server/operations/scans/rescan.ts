import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { handleCapture, handleDetect } from '~~/server/lib/pipeline/index.ts'
import { publish } from '~~/server/lib/publish.ts'
import { getScan } from '~~/server/lib/store.ts'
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
      if (!existing?.is_nuxt || !existing.final_url) return { domain, ok: false, error: 'no confirmed Nuxt hit for this domain' }
      await handleCapture({
        domain,
        scannedAt: existing.scanned_at,
        finalUrl: existing.final_url,
        candidateOgImage: existing.og_image,
        notify: false,
        recapture: true,
      }, { publish })
      const stored = await getScan(domain)
      const error = stored?.outcome === 'blocked' ? 'blocked: the site is not on the public internet' : stored?.error ?? null
      return { domain, ok: error === null, screenshotKey: stored?.screenshot_key ?? null, ogImageKey: stored?.og_image_key ?? null, error }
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
