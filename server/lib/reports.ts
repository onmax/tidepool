import { db } from './db/vitehub.ts'
import type { ScanRow } from './store.ts'

export interface DomainRow {
  domain: string
  first_seen_at: number
  last_seen_at: number
  seen_count: number
}

export interface NotificationRow {
  domain: string
  channel: string
  posted_at: number
}

/** What the store holds about one domain: its scan, sightings, notifications and Tranco rank. */
export async function domainReport(domain: string) {
  const [scan, seen, notifications, rank] = await Promise.all([
    db.one<ScanRow>('SELECT * FROM scans WHERE domain = $1', [domain]),
    db.one<DomainRow>('SELECT * FROM domains WHERE domain = $1', [domain]),
    db.query<NotificationRow>('SELECT * FROM notifications WHERE domain = $1 ORDER BY posted_at', [domain]),
    db.one<{ rank: number }>('SELECT rank FROM tranco_rank WHERE domain = $1', [domain]),
  ])
  return { scan, seen, notifications, rank: rank?.rank ?? null }
}

interface TotalsRow {
  domains: number
  scans: number
  nuxt_hits: number
  errors: number
  blocked: number
  pending_scan: number
  last_scan_at: number | null
}

/** Counts over the whole store, and the Nuxt versions of the hits, most common first. */
export async function storeTotals() {
  const [totals, versions] = await Promise.all([
    // `scans.domain` is the primary key, so the left join yields exactly one row per domain.
    db.one<TotalsRow>(`
      SELECT s.*, d.*
      FROM (
        SELECT COUNT(*) AS scans,
               COUNT(*) FILTER (WHERE is_nuxt) AS nuxt_hits,
               COUNT(*) FILTER (WHERE error IS NOT NULL) AS errors,
               COUNT(*) FILTER (WHERE outcome = 'blocked') AS blocked,
               MAX(scanned_at) AS last_scan_at
        FROM scans
      ) s, (
        SELECT COUNT(*) AS domains,
               COUNT(*) FILTER (WHERE s.domain IS NULL) AS pending_scan
        FROM domains d
        LEFT JOIN scans s ON s.domain = d.domain
      ) d
    `),
    db.query<{ version: string, count: number }>(`
      SELECT COALESCE(nuxt_version, 'unknown') AS version, COUNT(*) AS count
      FROM scans WHERE is_nuxt
      GROUP BY version ORDER BY COUNT(*) DESC
    `),
  ])
  // Aggregates over whole tables always return one row.
  if (!totals) throw new Error('the totals query returned no row')
  return {
    domains: totals.domains,
    scans: totals.scans,
    nuxtHits: totals.nuxt_hits,
    errors: totals.errors,
    blocked: totals.blocked,
    pendingScan: totals.pending_scan,
    lastScanAt: totals.last_scan_at,
    versions,
  }
}

/** How many Nuxt hits each detection signal fired on. */
export async function signalCounts(): Promise<Record<string, number>> {
  const rows = await db.query<{ name: string, count: number }>(`
    SELECT signal->>'name' AS name, COUNT(DISTINCT s.domain) AS count
    FROM scans s, jsonb_array_elements(s.signals) AS signal
    WHERE s.is_nuxt
    GROUP BY name
  `)
  return Object.fromEntries(rows.map(row => [row.name, row.count]))
}
