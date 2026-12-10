import { useDatabase, type DatabaseTransaction } from 'vite-hub/database'
import { withoutNul, type Db } from './client.ts'

// The database is resolved on every call: on Cloudflare each request has its own.
const database = () => useDatabase('default').db

class ViteHubDb implements Db {
  readonly #tx: DatabaseTransaction | null

  constructor(tx: DatabaseTransaction | null = null) {
    this.#tx = tx
  }

  get queueTransaction(): DatabaseTransaction | undefined {
    return this.#tx ?? undefined
  }

  // doctor-disable-next-line typescript/evidence/no-caller-chosen-result-type -- the caller states the row type of its own SQL
  async query<T extends object>(sql: string, params: unknown[] = []): Promise<T[]> {
    return (this.#tx ?? database()).$query<T>(sql, withoutNul(params))
  }

  // doctor-disable-next-line typescript/evidence/no-caller-chosen-result-type -- the caller states the row type of its own SQL
  async one<T extends object>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.query<T>(sql, params))[0]
  }

  async exec(sql: string): Promise<void> {
    await this.query(sql)
  }

  /** A transaction inside a transaction is a savepoint. */
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    const run = (tx: DatabaseTransaction) => fn(new ViteHubDb(tx))
    return this.#tx ? this.#tx.transaction(run) : database().transaction(run)
  }
}

/** The `Db` that the store and the pipeline use, over ViteHub's default Database. */
export const db: Db = new ViteHubDb()
