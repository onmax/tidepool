import pg from 'pg'
import { useDatabase } from 'vite-hub/database'
import { withoutNul, type Db } from './client.ts'

// Postgres hands back `int8`/`bigint` (including every `COUNT(*)`) as a string. Every
// caller here treats timestamps and counts as numbers.
pg.types.setTypeParser(20, Number)

type Queryable = Pick<pg.Pool, 'query'>

class PoolDb implements Db {
  readonly #client: pg.PoolClient | null

  constructor(client: pg.PoolClient | null = null) {
    this.#client = client
  }

  // The pool is resolved on every call: on Cloudflare each request has its own.
  get #queryable(): Queryable {
    return this.#client ?? this.#pool
  }

  get #pool(): pg.Pool {
    return useDatabase('default').db.$client
  }

  // doctor-disable-next-line typescript/evidence/no-caller-chosen-result-type -- the caller states the row type of its own SQL
  async query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
    const result = await this.#queryable.query(sql, withoutNul(params))
    // SAFETY: the caller states the row type of its own SQL, as with `pg.query<R>()`.
    return result.rows as T[]
  }

  // doctor-disable-next-line typescript/evidence/no-caller-chosen-result-type -- the caller states the row type of its own SQL
  async one<T>(sql: string, params: unknown[] = []): Promise<T | undefined> {
    return (await this.query<T>(sql, params))[0]
  }

  async exec(sql: string): Promise<void> {
    await this.#queryable.query(sql)
  }

  // TODO(vitehub): `db.transaction` takes Drizzle queries only, with no raw SQL and
  // positional `$n` parameters, so the transaction runs on a client taken from the pool.
  async transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    if (this.#client) throw new Error('nested transactions are not supported')
    const client = await this.#pool.connect()
    try {
      await client.query('BEGIN')
      const result = await fn(new PoolDb(client))
      await client.query('COMMIT')
      return result
    }
    catch (err) {
      await client.query('ROLLBACK').catch(() => {})
      throw err
    }
    finally {
      client.release()
    }
  }

  // ViteHub owns the pool.
  async close(): Promise<void> {}
}

/** The `Db` that the store and the pipeline use, over ViteHub's default Database. */
export const db: Db = new PoolDb()
