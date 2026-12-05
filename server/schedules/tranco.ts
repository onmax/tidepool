import { unzipSync } from 'fflate'
import { defineSchedule } from 'vite-hub/schedule'
import { getMeta, setMeta } from '../lib/db/meta.ts'
import { db } from '../lib/db/vitehub.ts'
import { parseTrancoCsv, type TrancoRow } from '../lib/ingest/tranco.ts'
import { log } from '../lib/log.ts'
import type { Db } from '../lib/db/client.ts'

const TRANCO_URL = 'https://tranco-list.eu/top-1m.csv.zip'
const INGESTED_AT_KEY = 'tranco_ingested_at'
/** Re-download only when this stale, so a restart or a second instance does not fetch again. */
const SKIP_IF_FRESHER_MS = 20 * 60 * 60 * 1000
const STAGING_TABLE = 'tranco_rank_staging'
/** Rows per staging insert. Each one travels as a single array parameter per column. */
const STAGE_CHUNK = 5000

async function stageChunk(tx: Db, rows: TrancoRow[]): Promise<void> {
  if (rows.length === 0) return
  await tx.query(`
    INSERT INTO ${STAGING_TABLE} (domain, rank)
    SELECT * FROM unnest($1::text[], $2::int[])
    ON CONFLICT DO NOTHING
  `, [rows.map(row => row.domain), rows.map(row => row.rank)])
}

/**
 * Replaces the `tranco_rank` contents with today's ranking of domains we've scanned.
 * Skipped when the previous run is less than 20 hours old.
 *
 * The CSV is staged into a temporary table and matched against `scans` in Postgres, so
 * the app never holds the domain list in memory. Both probes are primary-key lookups
 * on `scans`.
 */
export default defineSchedule({
  cron: '0 3 * * *',
  handler: async () => {
    const last = Number(await getMeta(db, INGESTED_AT_KEY) ?? 0)
    if (last > 0 && Date.now() - last < SKIP_IF_FRESHER_MS) {
      log.info(`[tranco] last ingested ${Math.round((Date.now() - last) / 3_600_000)}h ago; skipping`)
      return { count: 0, skipped: true }
    }

    log.info(`[tranco] downloading ${TRANCO_URL}`)
    const res = await fetch(TRANCO_URL)
    if (!res.ok) throw new Error(`tranco returned ${res.status}`)

    const archive = unzipSync(new Uint8Array(await res.arrayBuffer()))
    const csvBytes = Object.values(archive)[0]
    if (!csvBytes) throw new Error('tranco archive contained no file')

    const now = Date.now()
    const count = await db.transaction(async (tx) => {
      await tx.exec(`CREATE TEMP TABLE ${STAGING_TABLE} (domain text PRIMARY KEY, rank integer NOT NULL) ON COMMIT DROP`)

      let chunk: TrancoRow[] = []
      for (const row of parseTrancoCsv(new TextDecoder().decode(csvBytes))) {
        chunk.push(row)
        if (chunk.length >= STAGE_CHUNK) {
          await stageChunk(tx, chunk)
          chunk = []
        }
      }
      await stageChunk(tx, chunk)

      await tx.exec('DELETE FROM tranco_rank')
      await tx.query(`
        INSERT INTO tranco_rank (domain, rank, updated_at)
        SELECT s.domain, s.rank, $1
        FROM ${STAGING_TABLE} s
        WHERE EXISTS (SELECT 1 FROM scans x WHERE x.domain = s.domain)
           OR EXISTS (SELECT 1 FROM scans x WHERE x.domain = 'www.' || s.domain)
      `, [now])
      const row = await tx.one<{ c: number }>('SELECT COUNT(*) AS c FROM tranco_rank')
      return row?.c ?? 0
    })
    await setMeta(db, INGESTED_AT_KEY, String(now))
    log.info(`[tranco] stored ranks for ${count.toLocaleString()} scanned domain(s)`)
    return { count, skipped: false }
  },
})
