import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { config } from '~~/server/lib/config.ts'
import { db } from '~~/server/lib/db/vitehub.ts'
import { parseSignals } from '~~/server/lib/signals.ts'

async function count(sql: string, params: unknown[] = []): Promise<number> {
  return (await db.one<{ c: number }>(sql, params))?.c ?? 0
}

export default defineOperation({
  description: 'Count domains, scans, Nuxt hits and errors, with versions, signals and the latest activity.',
  kind: 'read',
  input: v.object({}),
  cli: { default: true },
  run: async () => {
    const [domains, scans, nuxtHits, errors, notified, pendingScan, dueForRescan, versions, signalRows, recentHits, recentErrors, topSeen, lastScan] = await Promise.all([
      count('SELECT COUNT(*) AS c FROM domains'),
      count('SELECT COUNT(*) AS c FROM scans'),
      count('SELECT COUNT(*) AS c FROM scans WHERE is_nuxt = 1'),
      count('SELECT COUNT(*) AS c FROM scans WHERE error IS NOT NULL'),
      count('SELECT COUNT(*) AS c FROM notifications'),
      count('SELECT COUNT(*) AS c FROM domains d WHERE NOT EXISTS (SELECT 1 FROM scans s WHERE s.domain = d.domain)'),
      count('SELECT COUNT(*) AS c FROM scans WHERE scanned_at < $1', [Date.now() - config.rescanAfterMs]),
      db.query<{ version: string, count: number }>(`
        SELECT COALESCE(nuxt_version, 'unknown') AS version, COUNT(*) AS count
        FROM scans WHERE is_nuxt = 1 GROUP BY version ORDER BY count DESC
      `),
      db.query<{ signals: string }>('SELECT signals FROM scans WHERE is_nuxt = 1'),
      db.query('SELECT domain, confidence, nuxt_version, title, scanned_at FROM scans WHERE is_nuxt = 1 ORDER BY scanned_at DESC LIMIT 10'),
      db.query('SELECT domain, error FROM scans WHERE error IS NOT NULL ORDER BY scanned_at DESC LIMIT 5'),
      db.query('SELECT domain, seen_count FROM domains ORDER BY seen_count DESC LIMIT 5'),
      db.one<{ c: number | null }>('SELECT MAX(scanned_at) AS c FROM scans'),
    ])
    const signalCounts = new Map<string, number>()
    for (const row of signalRows) {
      for (const { name } of parseSignals(row.signals)) signalCounts.set(name, (signalCounts.get(name) ?? 0) + 1)
    }
    return { domains, scans, nuxtHits, errors, notified, pendingScan, dueForRescan, versions, signals: Object.fromEntries(signalCounts), recentHits, recentErrors, topSeen, lastScanAt: lastScan?.c ?? null }
  },
})
