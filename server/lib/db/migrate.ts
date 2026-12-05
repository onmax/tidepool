import { readdirSync, readFileSync } from 'node:fs'
import { log } from '../log.ts'
import type { Db } from './client.ts'

/**
 * Arbitrary constant every migrating process shares, so two instances starting at the
 * same time queue behind each other instead of both applying the same file. Held until
 * the transaction ends.
 */
const MIGRATION_LOCK_ID = 0x6e757874

// The migrations are ViteHub's: `vitehub database migrate` applies them in the app. This
// copy is for tests, which run them on PGlite without starting the app.
const MIGRATIONS_DIR = new URL('../../databases/default/migrations/', import.meta.url)

/** Applies every migration folder in order whose name isn't yet in `schema_migrations`. */
export async function migrate(db: Db): Promise<string[]> {
  const folders = readdirSync(MIGRATIONS_DIR, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => entry.name)
    .sort()

  const applied = await db.transaction(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock($1)', [MIGRATION_LOCK_ID])
    await tx.exec(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        version    text PRIMARY KEY,
        applied_at bigint NOT NULL
      )
    `)

    const done = new Set(
      (await tx.query<{ version: string }>('SELECT version FROM schema_migrations')).map(row => row.version),
    )

    const appliedNow: string[] = []
    for (const folder of folders) {
      if (done.has(folder)) continue
      await tx.exec(readFileSync(new URL(`${folder}/migration.sql`, MIGRATIONS_DIR), 'utf8'))
      await tx.query('INSERT INTO schema_migrations (version, applied_at) VALUES ($1, $2)', [folder, Date.now()])
      appliedNow.push(folder)
    }
    return appliedNow
  })

  for (const folder of applied) log.info(`[db] applied migration ${folder}`)
  return applied
}
