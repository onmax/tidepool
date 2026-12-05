import { db } from '../lib/db/vitehub.ts'

export function query<T>(sql: string, params: unknown[] = []): Promise<T[]> {
  return db.query<T>(sql, params)
}

export async function one<T>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await db.one<T>(sql, params)) ?? null
}

export interface ScanRow {
  domain: string
  scanned_at: number
  is_nuxt: number
  nuxt_version: string | null
  confidence: number
  signals: string
  final_url: string | null
  title: string | null
  og_image: string | null
  screenshot_key: string | null
  og_image_key: string | null
  nsfw_label: 'safe' | 'suggestive' | 'nsfw' | null
  nsfw_score: number | null
  nsfw_categories: string | null
  nsfw_classified_at: number | null
  redirected_to: string | null
  error: string | null
  outcome: 'ok' | 'blocked' | 'error' | null
  block_signal: string | null
  http_status: number | null
  hosting_platform: string | null
  hosting_cdn: string | null
  alt_text: string | null
  capture_quality: string | null
  site_category: string | null
  vision_model: string | null
}

export interface DomainRow {
  domain: string
  first_seen_at: number
  last_seen_at: number
  seen_count: number
}

export interface NotificationRow {
  domain: string
  channel: string
  claimed_at: number
  posted_at: number | null
}
