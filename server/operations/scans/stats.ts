import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { config } from '~~/server/lib/config.ts'
import { db } from '~~/server/lib/db/vitehub.ts'
import { signalCounts, storeTotals } from '~~/server/lib/reports.ts'

async function count(sql: string, params: unknown[] = []): Promise<number> {
  return (await db.one<{ c: number }>(sql, params))?.c ?? 0
}

export default defineOperation({
  description: 'Count domains, scans, Nuxt hits and errors, with versions, signals and the latest activity.',
  kind: 'read',
  input: v.object({}),
  cli: { default: true },
  run: async () => {
    const [totals, notified, dueForRescan, signals, recentHits, recentErrors, topSeen] = await Promise.all([
      storeTotals(),
      count('SELECT COUNT(*)::int AS c FROM notifications'),
      count('SELECT COUNT(*)::int AS c FROM scans WHERE scanned_at < $1', [Date.now() - config.rescanAfterMs]),
      signalCounts(),
      db.query('SELECT domain, confidence, nuxt_version, title, scanned_at::float8 AS scanned_at FROM scans WHERE is_nuxt ORDER BY scanned_at DESC LIMIT 10'),
      db.query('SELECT domain, error FROM scans WHERE error IS NOT NULL ORDER BY scanned_at DESC LIMIT 5'),
      db.query('SELECT domain, seen_count FROM domains ORDER BY seen_count DESC LIMIT 5'),
    ])
    return { ...totals, notified, dueForRescan, signals, recentHits, recentErrors, topSeen }
  },
})
