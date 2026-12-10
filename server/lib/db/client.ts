import type { QueueTransaction } from 'vite-hub/queue'

/**
 * The database surface every store function and job works against. `query`/`one` take
 * positional `$n` parameters as Postgres does; `exec` runs a statement without parameters.
 */
export interface Db {
  // doctor-disable-next-line typescript/evidence/no-caller-chosen-result-type -- the caller states the row type of its own SQL
  query<T extends object>(sql: string, params?: unknown[]): Promise<T[]>
  // doctor-disable-next-line typescript/evidence/no-caller-chosen-result-type -- the caller states the row type of its own SQL
  one<T extends object>(sql: string, params?: unknown[]): Promise<T | undefined>
  exec(sql: string): Promise<void>
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>
  /** The ViteHub transaction of this `Db`, when it is one. A Queue send with it waits for the commit. */
  readonly queueTransaction?: QueueTransaction
}

/**
 * Postgres `text` cannot hold NUL, and a scraped title can contain it. Strips NUL from
 * string parameters, including the arrays passed to `unnest`.
 */
export function withoutNul(params: unknown[]): unknown[] {
  return params.map(value =>
    typeof value === 'string'
      ? value.replaceAll('\0', '')
      : Array.isArray(value)
        ? value.map(item => typeof item === 'string' ? item.replaceAll('\0', '') : item)
        : value,
  )
}
