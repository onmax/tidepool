import { createError, defineEventHandler, getRouterParam } from 'nuxt/server'
import type { HitDetailResponse } from '#shared/api'
import { domainReport } from '~~/server/lib/reports.ts'
import { CDN_CACHE } from '~~/server/lib/hits-query.ts'
import { parseSignals } from '~~/server/lib/signals.ts'

export default defineEventHandler(async (event): Promise<HitDetailResponse> => {
  const domain = getRouterParam(event, 'domain')
  if (!domain) throw createError({ status: 400, statusText: 'domain required' })

  const { scan, seen, notifications, rank } = await domainReport(domain)
  if (!scan) throw createError({ status: 404, statusText: 'not found' })
  event.res.headers.set('cache-control', CDN_CACHE)

  return {
    rank,
    domain: scan.domain,
    isNuxt: scan.is_nuxt,
    scannedAt: scan.scanned_at,
    version: scan.nuxt_version,
    confidence: scan.confidence,
    signals: parseSignals(scan.signals),
    finalUrl: scan.final_url,
    title: scan.title,
    error: scan.error,
    outcome: scan.outcome,
    blockSignal: scan.block_signal,
    httpStatus: scan.http_status,
    hostingPlatform: scan.hosting_platform,
    hostingCdn: scan.hosting_cdn,
    image: imageSourcesFor({
      screenshotKey: scan.screenshot_key,
      ogImageKey: scan.og_image_key,
      nsfwLabel: scan.nsfw_label,
      altText: scan.alt_text,
      captureQuality: scan.capture_quality,
    }),
    siteCategory: scan.site_category,
    redirectedTo: scan.redirected_to,
    firstSeenAt: seen?.first_seen_at ?? null,
    lastSeenAt: seen?.last_seen_at ?? null,
    seenCount: seen?.seen_count ?? null,
    notifications: notifications.map(n => ({ channel: n.channel, postedAt: n.posted_at })),
  }
})
