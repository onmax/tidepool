import type { StatsResponse, VersionBucket } from '#shared/api'
import { defineEventHandler } from 'nuxt/server'
import { db } from '../lib/db/vitehub.ts'
import { storeTotals } from '../lib/reports.ts'

export default defineEventHandler(async (): Promise<StatsResponse> => {
  const [{ versions: rawVersions, ...totals }, notificationChannels, hosting, published] = await Promise.all([
    storeTotals(),
    db.query<{ channel: string, count: number }>(`
      SELECT channel, COUNT(*)::int AS count FROM notifications
      GROUP BY channel
    `),
    db.query<{ label: string, count: number }>(`
      SELECT COALESCE(
        hosting_platform,
        CASE WHEN hosting_cdn IS NOT NULL THEN hosting_cdn || ' (cdn)' END,
        'unknown'
      ) AS label, COUNT(*)::int AS count
      FROM scans WHERE is_nuxt
      GROUP BY label ORDER BY COUNT(*) DESC
    `),
    // The versions published to npm, as written by the nuxt-versions schedule.
    db.query<{ version: string }>('SELECT version FROM nuxt_versions')
      .then(rows => new Set(rows.map(row => row.version))),
  ])

  const stats = {
    domains: totals.domains,
    scans: totals.scans,
    nuxtHits: totals.nuxtHits,
    errors: totals.errors,
    notifications: notificationChannels.reduce((sum, row) => sum + row.count, 0),
    blocked: totals.blocked,
    pendingScan: totals.pendingScan,
    lastScanAt: totals.lastScanAt,
  }

  // Versions split into three buckets used by the dashboard's chart vs. sidebar:
  //   'published'    - found in npm's nuxt registry
  //   'off-registry' - semver-shaped but not in npm (detection leak)
  //   'unknown'      - Nuxt was detected but no version could be sniffed
  // When the registry table is empty (first boot before ingest runs), every detected version
  // falls back to 'published' so the dataset isn't silently mislabelled.
  const haveRegistry = published.size > 0
  const versions = rawVersions.map((row) => {
    let bucket: VersionBucket
    if (row.version === 'unknown') bucket = 'unknown'
    else if (!haveRegistry) bucket = 'published'
    else bucket = published.has(row.version) ? 'published' : 'off-registry'
    return { ...row, bucket }
  })

  return { stats, versions, hosting, notificationChannels }
})
