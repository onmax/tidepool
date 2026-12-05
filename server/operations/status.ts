import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { db } from '../lib/db/vitehub.ts'
import { toDomain } from './lib/domain.ts'

export default defineOperation({
  name: 'scans.status',
  description: 'Show the stored scan, sightings, notifications and Tranco rank of one domain.',
  section: 'scans',
  kind: 'read',
  input: v.object({ domain: v.string() }),
  cli: { positional: ['domain'] },
  run: async ({ domain: raw }) => {
    const domain = toDomain(raw)
    const [scan, seen, notifications, rank] = await Promise.all([
      db.one('SELECT * FROM scans WHERE domain = $1', [domain]),
      db.one('SELECT first_seen_at, last_seen_at, seen_count FROM domains WHERE domain = $1', [domain]),
      db.query('SELECT channel, posted_at FROM notifications WHERE domain = $1 AND posted_at IS NOT NULL ORDER BY posted_at', [domain]),
      db.one<{ rank: number }>(`SELECT rank FROM tranco_rank WHERE domain = $1 OR domain = REPLACE($1, 'www.', '') LIMIT 1`, [domain]),
    ])
    return { domain, scan: scan ?? null, seen: seen ?? null, notifications, rank: rank?.rank ?? null }
  },
})
