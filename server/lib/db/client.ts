/**
 * The database surface every store function and job works against. `query`/`one` take
 * positional `$n` parameters as Postgres does; `exec` is for statements that must not be
 * parameterised (the migration files).
 */
export interface Db {
  query<T>(sql: string, params?: unknown[]): Promise<T[]>
  one<T>(sql: string, params?: unknown[]): Promise<T | undefined>
  exec(sql: string): Promise<void>
  transaction<T>(fn: (tx: Db) => Promise<T>): Promise<T>
  close(): Promise<void>
}

/**
 * Postgres `text` cannot hold NUL, while scraped titles and the SQLite history can. Strips
 * it from string parameters, including the arrays passed to `unnest`.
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
