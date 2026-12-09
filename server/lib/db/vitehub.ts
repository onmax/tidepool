import pg from 'pg'
import { useDatabase, type PostgresTransaction } from 'vite-hub/database'
import { withoutNul, type Db } from './client.ts'

// Postgres hands back `int8`/`bigint` (including every `COUNT(*)`) as a string. Every
// caller here treats timestamps and counts as numbers.
pg.types.setTypeParser(20, Number)

// The database is resolved on every call: on Cloudflare each request has its own.
const database = () => useDatabase('default').db

type Transaction = PostgresTransaction<ReturnType<typeof database>['_']['relations']>
type Run = (sql: string, params: readonly unknown[]) => Promise<unknown[]>

class ViteHubDb implements Db {
  readonly #tx: Transaction | null

  constructor(tx: Transaction | null = null) {
    this.#tx = tx
  }

  #run: Run = async (sql, params) => {
    if (this.#tx) return this.#tx.$query(sql, params)
    // TODO(vitehub): the Database has `$query()` only on a transaction, so a query outside
    // one goes to the driver's pool.
    return (await database().$client.query(sql, [...params])).rows
  }

  // doctor-disable-next-line typescript/evidence/no-caller-chosen-result-type -- the caller states the row type of its own SQL
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    // SAFETY: the caller states the row type of its own SQL. TODO(vitehub): `$query()`
    // returns `Record<string, unknown>[]` and cannot name the row type.
    return await this.#run(sql, withoutNul(params)) as T[]
  }

  // doctor-disable-next-line typescript/evidence/no-caller-chosen-result-type -- the caller states the row type of its own SQL
  async one<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.query<T>(sql, params))[0]
  }

  async exec(sql: string): Promise<void> {
    await this.#run(sql, [])
  }

  /** A transaction inside a transaction is a savepoint. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const run = (tx: Transaction) => fn(new ViteHubDb(tx))
    return this.#tx ? this.#tx.transaction(run) : database().transaction(run)
  }

  // ViteHub owns the pool.
  async close(): Promise<void> {}
}

/** The `Db` that the store and the pipeline use, over ViteHub's default Database. */
export const db: Db = new ViteHubDb()
