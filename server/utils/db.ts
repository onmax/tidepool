import { db } from '../lib/db/vitehub.ts'

export function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return db.query<T>(sql, params)
}

export async function one<T>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await db.one<T>(sql, params)) ?? null
}

export type { ScanRow } from '../lib/store.ts'

export interface DomainRow {
  domain: string
  first_seen_at: number
  last_seen_at: number
  seen_count: number
}

export interface NotificationRow {
  domain: string
  channel: string
  posted_at: number
}
