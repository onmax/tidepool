import { AsyncLocalStorage } from 'node:async_hooks'
import * as v from 'valibot'
import { config } from './config.ts'
import type { Db } from './db/client.ts'
import { db as vitehubDb } from './db/vitehub.ts'
import type { Messages } from './pipeline/types.ts'
import type { VisionResult } from './vision/vision.ts'

let db: Db = vitehubDb
const currentTransaction = new AsyncLocalStorage<Db>()

/** Replaces ViteHub's default Database, for tests that fail or track its calls. */
export function setDb(next: Db): void {
  db = next
}

function getDb(): Db {
  return currentTransaction.getStore() ?? db
}

/**
 * Runs `fn` in a single transaction. Every store call made while it runs joins that
 * transaction, and a call made inside an open transaction joins the outer one.
 */
export async function withTransaction<T>(fn: () => Promise<T>): Promise<T> {
  if (currentTransaction.getStore()) return fn()
  return getDb().transaction(tx => currentTransaction.run(tx, fn))
}

// Postgres drivers read `bigint` as a string. Each query casts the `bigint` columns it reads
// to `float8`: the millisecond times and serial ids here stay far below 2^53.

const SCAN_COLUMNS = `domain, scanned_at::float8 AS scanned_at, is_nuxt, nuxt_version, confidence, signals,
  final_url, title, og_image, redirected_to, error, outcome, block_signal, http_status, hosting_platform,
  hosting_cdn, screenshot_key, og_image_key, nsfw_label, nsfw_classified_at::float8 AS nsfw_classified_at,
  alt_text, capture_quality, site_category, vision_model, captured_at::float8 AS captured_at`

const REPLY_REQUEST_COLUMNS = `message_id, domain, channel, author_id, target, requested_at::float8 AS requested_at,
  replied_at::float8 AS replied_at, status, attempts, last_error`

const OUTBOX_COLUMNS = `id::float8 AS id, topic, payload, idempotency_key, created_at::float8 AS created_at,
  published_at::float8 AS published_at, attempts, last_error, next_attempt_at::float8 AS next_attempt_at`

export interface ScanRow {
  domain: string
  scanned_at: number
  is_nuxt: boolean
  nuxt_version: string | null
  confidence: number
  /** jsonb: the detection signals. Read them with `parseSignals`. */
  signals: unknown
  final_url: string | null
  title: string | null
  og_image: string | null
  /** Set when the scan target redirected to a different registrable domain; the actual
   *  Nuxt detection was performed against that destination, not this row's domain. */
  redirected_to: string | null
  error: string | null
  /** How the scan attempt went: 'ok', 'blocked' (bot-mitigation wall answered instead
   *  of the real page, so a false is_nuxt is untrustworthy), or 'error'. */
  outcome: 'ok' | 'blocked' | 'error'
  /** Which mitigation was detected when outcome = 'blocked' (or when a confirmed hit
   *  still tripped a vendor marker), e.g. 'cloudflare-challenge', 'datadome'. */
  block_signal: string | null
  /** HTTP status of the HTML fetch, null when the fetch itself failed. */
  http_status: number | null
  /** Origin hosting platform slug (e.g. 'vercel', 'netlify', 'fly'), header-detected.
   *  Null when the origin isn't identifiable, including Cloudflare Pages/Workers sites
   *  where only the CDN is visible. */
  hosting_platform: string | null
  /** Third-party CDN fronting the site (e.g. 'cloudflare', 'fastly'), independent of
   *  the platform: vercel + cloudflare is a common combination. */
  hosting_cdn: string | null
  /** Blob key of the screenshot. Null when no capture had a verdict. */
  screenshot_key: string | null
  /** Blob key of the og:image copy, stored only after the vision model read it. */
  og_image_key: string | null
  /** NSFW classification: 'safe' renders normally on-site, 'suggestive' renders normally
   *  too, 'nsfw' gets blurred with a click-to-reveal control. Null = never classified. */
  nsfw_label: 'safe' | 'suggestive' | 'nsfw' | null
  /** When classification last ran (ms). */
  nsfw_classified_at: number | null
  /** Vision-model description of the screenshot, suitable for alt text. */
  alt_text: string | null
  /** Whether the capture shows the real page or a wall/error state. */
  capture_quality: string | null
  /** What kind of site the screenshot shows. */
  site_category: string | null
  /** Vision model id that produced the three columns above. */
  vision_model: string | null
  /** When the capture step last ran. Newer than `scanned_at` means this scan has its capture. */
  captured_at: number | null
}

export async function recordDomainSeen(domain: string): Promise<void> {
  const now = Date.now()
  await getDb().query(`
    INSERT INTO domains (domain, first_seen_at, last_seen_at, seen_count)
    VALUES ($1, $2, $2, 1)
    ON CONFLICT (domain) DO UPDATE SET
      last_seen_at = excluded.last_seen_at,
      seen_count = domains.seen_count + 1
  `, [domain, now])
}

export async function getScan(domain: string): Promise<ScanRow | undefined> {
  return getDb().one<ScanRow>(`SELECT ${SCAN_COLUMNS} FROM scans WHERE domain = $1`, [domain])
}

/**
 * Detection-stage write: signals, confidence, candidate og:image URL. Used by the
 * detection queue worker as the first write for a scan; capture writes follow up via
 * `recordCapture`. Safe to call even when capture is queued/in-flight: the upsert only
 * touches detection columns. A scan that is not newer than the stored one is not written,
 * so a slow detection cannot replace a newer one. Returns whether the row took this scan.
 */
export async function recordDetection(input: {
  domain: string
  /** The scan's ID: a capture message names its scan by this time. */
  scannedAt: number
  isNuxt: boolean
  nuxtVersion: string | null
  confidence: number
  signals: unknown
  finalUrl: string | null
  title: string | null
  ogImage: string | null
  redirectedTo: string | null
  error: string | null
  outcome: 'ok' | 'blocked' | 'error'
  blockSignal: string | null
  httpStatus: number | null
  hostingPlatform: string | null
  hostingCdn: string | null
}): Promise<boolean> {
  const rows = await getDb().query(`
    INSERT INTO scans (domain, scanned_at, is_nuxt, nuxt_version, confidence, signals, final_url, title, og_image, redirected_to, error, outcome, block_signal, http_status, hosting_platform, hosting_cdn)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)
    ON CONFLICT (domain) DO UPDATE SET
      scanned_at = excluded.scanned_at,
      is_nuxt = excluded.is_nuxt,
      nuxt_version = excluded.nuxt_version,
      confidence = excluded.confidence,
      signals = excluded.signals,
      final_url = excluded.final_url,
      title = excluded.title,
      og_image = excluded.og_image,
      redirected_to = excluded.redirected_to,
      error = excluded.error,
      outcome = excluded.outcome,
      block_signal = excluded.block_signal,
      http_status = excluded.http_status,
      hosting_platform = excluded.hosting_platform,
      hosting_cdn = excluded.hosting_cdn
    WHERE scans.scanned_at < excluded.scanned_at
    RETURNING 1
  `, [
    input.domain,
    input.scannedAt,
    input.isNuxt,
    input.nuxtVersion,
    input.confidence,
    JSON.stringify(input.signals),
    input.finalUrl,
    input.title,
    input.ogImage,
    input.redirectedTo,
    input.error,
    input.outcome,
    input.blockSignal,
    input.httpStatus,
    input.hostingPlatform,
    input.hostingCdn,
  ])
  return rows.length > 0
}

/**
 * Capture-stage write for the scan that started at `scannedAt`. A capture with a verdict
 * replaces the screenshot, the og:image copy and the vision columns together, so the row
 * never pairs an image with the verdict of another one. A capture without a verdict keeps
 * the images and verdict of the last good capture. The error column takes the error of this
 * capture, so a good capture clears it. A Browser egress block stores the scan as `blocked`,
 * like detection does.
 *
 * Returns null when a newer scan replaced this one, else the Blob keys that no column
 * points to anymore.
 */
export async function recordCapture(input: {
  domain: string
  scannedAt: number
  screenshotKey: string | null
  ogImageKey: string | null
  nsfwLabel: 'safe' | 'suggestive' | 'nsfw' | null
  nsfwClassifiedAt: number | null
  error: string | null
  vision: VisionResult | null
  blocked: boolean
}): Promise<string[] | null> {
  const rows = await getDb().query<{ screenshot_key: string | null, og_image_key: string | null }>(`
    WITH previous AS (
      SELECT domain, screenshot_key, og_image_key FROM scans
      WHERE domain = $10 AND scanned_at = $12
      FOR UPDATE
    )
    UPDATE scans SET
      screenshot_key = CASE WHEN $3::text IS NULL THEN scans.screenshot_key ELSE $1 END,
      og_image_key = CASE WHEN $3::text IS NULL THEN scans.og_image_key ELSE $2 END,
      nsfw_label = COALESCE($3, scans.nsfw_label),
      nsfw_classified_at = CASE WHEN $3::text IS NULL THEN scans.nsfw_classified_at ELSE $4 END,
      alt_text = CASE WHEN $3::text IS NULL THEN scans.alt_text ELSE $5 END,
      capture_quality = CASE WHEN $3::text IS NULL THEN scans.capture_quality ELSE $6 END,
      site_category = CASE WHEN $3::text IS NULL THEN scans.site_category ELSE $7 END,
      vision_model = CASE WHEN $3::text IS NULL THEN scans.vision_model ELSE $8 END,
      error = $9,
      captured_at = $11,
      outcome = CASE WHEN $13 THEN 'blocked' ELSE scans.outcome END,
      block_signal = CASE WHEN $13 THEN 'egress-blocked' ELSE scans.block_signal END
    FROM previous
    WHERE scans.domain = previous.domain
    RETURNING previous.screenshot_key, previous.og_image_key
  `, [
    input.screenshotKey,
    input.ogImageKey,
    input.nsfwLabel,
    input.nsfwClassifiedAt,
    input.vision?.altText ?? null,
    input.vision?.capture ?? null,
    input.vision?.category ?? null,
    input.vision?.model ?? null,
    input.error,
    input.domain,
    Date.now(),
    input.scannedAt,
    input.blocked,
  ])
  const [previous] = rows
  if (!previous) return null
  if (input.nsfwLabel === null) return []
  return [previous.screenshot_key, previous.og_image_key]
    .filter((key): key is string => key !== null && key !== input.screenshotKey && key !== input.ogImageKey)
}

export interface VersionCheckRow {
  id: number
  checked_at: number
  is_nuxt: boolean
  nuxt_version: string | null
  outcome: string
  block_signal: string | null
  /** How many times we've observed this same state. Corroboration: a state seen once
   *  could be a fluke, a state seen twice is probably real. */
  observations: number
}

export async function lastVersionCheck(domain: string): Promise<VersionCheckRow | undefined> {
  return getDb().one<VersionCheckRow>(`
    SELECT id::float8 AS id, checked_at::float8 AS checked_at, is_nuxt, nuxt_version, outcome, block_signal, observations FROM version_checks
    WHERE domain = $1 ORDER BY checked_at DESC LIMIT 1
  `, [domain])
}

/**
 * Records the raw observation, blocked and errored ones included. This is the history:
 * unlike `scans` it is never smoothed, because the churn derivation needs to see the
 * unfiltered sequence (a held downgrade is still a real negative observation).
 *
 * Each row is a state interval rather than a single reading. Re-observing the same state
 * bumps `observations` and `last_confirmed_at` instead of appending, which keeps the
 * table compact while still recording corroboration: the churn rules need to know that
 * we saw "not Nuxt" twice, not merely that the state changed once.
 */
export async function recordVersionCheck(input: {
  domain: string
  isNuxt: boolean
  nuxtVersion: string | null
  outcome: 'ok' | 'blocked' | 'error'
  blockSignal: string | null
  checkedAt?: number
}): Promise<void> {
  const previous = await lastVersionCheck(input.domain)
  if (
    previous
    && previous.is_nuxt === input.isNuxt
    && previous.nuxt_version === input.nuxtVersion
    && previous.outcome === input.outcome
    && previous.block_signal === input.blockSignal
  ) {
    await getDb().query(
      `UPDATE version_checks SET last_confirmed_at = $1, observations = observations + 1 WHERE id = $2`,
      [input.checkedAt ?? Date.now(), previous.id],
    )
    return
  }
  await getDb().query(`
    INSERT INTO version_checks (domain, checked_at, is_nuxt, nuxt_version, outcome, block_signal)
    VALUES ($1, $2, $3, $4, $5, $6)
    ON CONFLICT (domain, checked_at) DO NOTHING
  `, [
    input.domain,
    input.checkedAt ?? Date.now(),
    input.isNuxt,
    input.nuxtVersion,
    input.outcome,
    input.blockSignal,
  ])
}

/** Records that a hit went to `channel`. A repeat keeps the first row. */
export async function recordNotification(domain: string, channel: string): Promise<void> {
  await getDb().query(
    'INSERT INTO notifications (domain, channel, posted_at) VALUES ($1, $2, $3) ON CONFLICT (domain, channel) DO NOTHING',
    [domain, channel, Date.now()],
  )
}

export interface ReplyRequestRow {
  /** The Bluesky post URI or the Discord message ID. */
  message_id: string
  domain: string
  channel: 'bluesky' | 'discord'
  /** The Bluesky DID or the Discord user ID. */
  author_id: string
  /** jsonb: what the Channel needs to answer in place. Read it with `replyOf`. */
  target: unknown
  requested_at: number
  replied_at: number | null
  status: 'pending' | 'sent' | 'ignored' | 'failed'
  attempts: number
  last_error: string | null
}

const BlueskyTarget = v.object({ postCid: v.string(), rootUri: v.string(), rootCid: v.string() })
const DiscordTarget = v.object({ thread: v.string() })

/** The reply message that a stored request answers. Throws when its target has another shape. */
export function replyOf(row: ReplyRequestRow): Messages['reply'] {
  return row.channel === 'discord'
    ? { channel: 'discord', messageId: row.message_id, authorId: row.author_id, domain: row.domain, ...v.parse(DiscordTarget, row.target) }
    : { channel: 'bluesky', postUri: row.message_id, authorDid: row.author_id, domain: row.domain, ...v.parse(BlueskyTarget, row.target) }
}

/**
 * Records a request to scan `domain` and reply to its message. Idempotent: a duplicate
 * `(message_id, domain)` is ignored, so processing the same mention again after a restart
 * can't queue a second reply. A request stored as `ignored` is kept to show who asked, and
 * never answered.
 */
export async function recordReplyRequest(message: Messages['reply'], status: 'pending' | 'ignored' = 'pending'): Promise<void> {
  const [messageId, authorId, target] = message.channel === 'discord'
    ? [message.messageId, message.authorId, { thread: message.thread }]
    : [message.postUri, message.authorDid, { postCid: message.postCid, rootUri: message.rootUri, rootCid: message.rootCid }]
  await getDb().query(`
    INSERT INTO reply_requests (message_id, domain, channel, author_id, target, requested_at, status)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    ON CONFLICT (message_id, domain) DO NOTHING
  `, [messageId, message.domain, message.channel, authorId, JSON.stringify(target), Date.now(), status])
}

/**
 * Pending reply requests for `domain`. The caller is expected to post each one and then
 * mark it sent via `markReplySent`; this function does not mutate state on its own so a
 * crash mid-flush leaves the row pending for the next pass.
 */
export async function pendingRepliesForDomain(domain: string): Promise<ReplyRequestRow[]> {
  return getDb().query<ReplyRequestRow>(
    `SELECT ${REPLY_REQUEST_COLUMNS} FROM reply_requests WHERE domain = $1 AND status = 'pending' ORDER BY requested_at ASC`,
    [domain],
  )
}

/** The oldest pending requests made before `before`. */
export async function pendingRepliesBefore(before: number, limit: number): Promise<ReplyRequestRow[]> {
  return getDb().query<ReplyRequestRow>(
    `SELECT ${REPLY_REQUEST_COLUMNS} FROM reply_requests WHERE status = 'pending' AND requested_at < $1 ORDER BY requested_at ASC LIMIT $2`,
    [before, limit],
  )
}

/** Ends every pending request made before `before` as `failed`, and returns how many. */
export async function expirePendingReplies(before: number): Promise<number> {
  const rows = await getDb().query<{ message_id: string }>(`
    UPDATE reply_requests SET status = 'failed', last_error = 'expired: no scan answered it in time'
    WHERE status = 'pending' AND requested_at < $1
    RETURNING message_id
  `, [before])
  return rows.length
}

export async function markReplySent(messageId: string, domain: string): Promise<void> {
  await getDb().query(
    `UPDATE reply_requests SET replied_at = $1, status = 'sent' WHERE message_id = $2 AND domain = $3`,
    [Date.now(), messageId, domain],
  )
}

/** Ends a pending request without a reply. */
export async function markReplyIgnored(messageId: string, domain: string): Promise<void> {
  await getDb().query(
    `UPDATE reply_requests SET status = 'ignored' WHERE message_id = $1 AND domain = $2 AND status = 'pending'`,
    [messageId, domain],
  )
}

/** Counts a failed send. The request ends as `failed` when it reaches `maxAttempts`. */
export async function markReplyFailed(messageId: string, domain: string, error: string, maxAttempts: number): Promise<void> {
  await getDb().query(`
    UPDATE reply_requests SET
      attempts = attempts + 1,
      last_error = $3,
      status = CASE WHEN attempts + 1 >= $4 THEN 'failed' ELSE status END
    WHERE message_id = $1 AND domain = $2 AND status = 'pending'
  `, [messageId, domain, error, maxAttempts])
}

/**
 * True iff we've already sent a reply (or attempted one and recorded success) for this
 * `(message_id, domain)` pair. Used by the immediate-reply path to dedupe against the
 * pending-flush path on the rare race where both run.
 */
export async function hasReplied(messageId: string, domain: string): Promise<boolean> {
  const row = await getDb().one<{ replied: boolean }>(
    'SELECT replied_at IS NOT NULL AS replied FROM reply_requests WHERE message_id = $1 AND domain = $2',
    [messageId, domain],
  )
  return row?.replied ?? false
}

export interface OutboxRow {
  id: number
  topic: string
  /** jsonb: the message. */
  payload: unknown
  idempotency_key: string
  created_at: number
  published_at: number | null
  attempts: number
  last_error: string | null
  next_attempt_at: number | null
}

/**
 * Records a message to publish. An unpublished row with the same key is kept and takes the
 * new payload, so a handler that runs again for the same message adds no second row. A
 * published row with the same key is replaced: the queue holds the key for `DEDUPE_WINDOW`,
 * so a repeat inside the window publishes nothing.
 */
export async function enqueueOutbox(input: { topic: string, payload: unknown, idempotencyKey: string }, now = Date.now()): Promise<void> {
  await getDb().query('DELETE FROM outbox WHERE idempotency_key = $1 AND published_at IS NOT NULL', [input.idempotencyKey])
  await getDb().query(`
    INSERT INTO outbox (topic, payload, idempotency_key, created_at) VALUES ($1, $2, $3, $4)
    ON CONFLICT (idempotency_key) DO UPDATE SET topic = excluded.topic, payload = excluded.payload
  `, [input.topic, JSON.stringify(input.payload), input.idempotencyKey, now])
}

export async function unpublishedOutbox(keys: string[]): Promise<OutboxRow[]> {
  return getDb().query<OutboxRow>(
    `SELECT ${OUTBOX_COLUMNS} FROM outbox WHERE idempotency_key = ANY($1::text[]) AND published_at IS NULL ORDER BY id`,
    [keys],
  )
}

export async function markOutboxPublished(key: string, now = Date.now()): Promise<void> {
  await getDb().query(
    'UPDATE outbox SET published_at = COALESCE(published_at, $2), attempts = attempts + 1 WHERE idempotency_key = $1',
    [key, now],
  )
}

const OUTBOX_RETRY_BASE_MS = 60_000
const OUTBOX_RETRY_MAX_MS = 6 * 60 * 60 * 1000

/** Records a failed send and holds the row back for 1 min, 2 min, 4 min and so on, at most 6 hours. */
export async function markOutboxFailed(key: string, error: string, now = Date.now()): Promise<void> {
  await getDb().query(`
    UPDATE outbox SET attempts = attempts + 1, last_error = $2,
      next_attempt_at = $3::bigint + LEAST(power(2, LEAST(attempts, 30)) * $4, $5)::bigint
    WHERE idempotency_key = $1
  `, [key, error, now, OUTBOX_RETRY_BASE_MS, OUTBOX_RETRY_MAX_MS])
}

/** Position of the last row a sweep has handled, in `(created_at, id)` order. */
export interface OutboxCursor { createdAt: number, id: number }

export interface DueOutboxQuery {
  /** Only rows created before this time. */
  before: number
  /** Rows waiting for a retry after this time are skipped. */
  now: number
  /** Rows that failed this many times are skipped. */
  maxAttempts: number
  limit: number
  cursor: OutboxCursor | null
}

/**
 * Locks up to `limit` unpublished rows that are due, after `cursor`, oldest first. Rows
 * locked by another transaction are skipped, so concurrent sweeps take disjoint rows.
 * Call inside `withTransaction`; the locks last until it ends.
 */
export async function lockDueOutbox(query: DueOutboxQuery): Promise<OutboxRow[]> {
  return getDb().query<OutboxRow>(`
    SELECT ${OUTBOX_COLUMNS} FROM outbox
    WHERE published_at IS NULL AND created_at < $1
      AND attempts < $5 AND (next_attempt_at IS NULL OR next_attempt_at <= $6)
      AND ($2::bigint IS NULL OR (created_at, id) > ($2::bigint, $3::bigint))
    ORDER BY created_at, id
    LIMIT $4
    FOR UPDATE SKIP LOCKED
  `, [query.before, query.cursor?.createdAt ?? null, query.cursor?.id ?? null, query.limit, query.maxAttempts, query.now])
}

/**
 * Deletes rows published before `before`, and rows created before `before` that failed
 * `maxAttempts` times. Returns how many went.
 */
export async function pruneOutbox(before: number, maxAttempts: number): Promise<number> {
  const row = await getDb().one<{ c: number }>(`
    WITH deleted AS (
      DELETE FROM outbox
      WHERE published_at < $1 OR (published_at IS NULL AND attempts >= $2 AND created_at < $1)
      RETURNING 1
    )
    SELECT COUNT(*)::int AS c FROM deleted
  `, [before, maxAttempts])
  return row?.c ?? 0
}

function windowStart(windowMs: number, now: number): number {
  return Math.floor(now / windowMs) * windowMs
}

/**
 * Counts one use of `name` in the window that holds `now`, and says whether it fits under
 * `limit`. A limit of 0 or less allows none. The conditional upsert makes the check and the
 * count one step, so concurrent callers cannot pass the limit together.
 */
export async function claimBudget(name: string, limit: number, windowMs: number, now: number): Promise<boolean> {
  if (limit <= 0) return false
  const row = await getDb().one<{ used: number }>(`
    INSERT INTO budgets (name, window_start, used) VALUES ($1, $2, 1)
    ON CONFLICT (name, window_start) DO UPDATE SET used = budgets.used + 1
    WHERE budgets.used < $3
    RETURNING used
  `, [name, windowStart(windowMs, now), limit])
  return row !== undefined
}

/** Gives back one use that `claimBudget` counted with the same `now`, for work that did not run. */
export async function releaseBudget(name: string, windowMs: number, now: number): Promise<void> {
  await getDb().query(
    'UPDATE budgets SET used = GREATEST(used - 1, 0) WHERE name = $1 AND window_start = $2',
    [name, windowStart(windowMs, now)],
  )
}

/** Deletes the budget windows that started before `before`. Returns how many it deleted. */
export async function pruneBudgets(before: number): Promise<number> {
  const row = await getDb().one<{ c: number }>(`
    WITH deleted AS (DELETE FROM budgets WHERE window_start < $1 RETURNING 1)
    SELECT COUNT(*)::int AS c FROM deleted
  `, [before])
  return row?.c ?? 0
}
