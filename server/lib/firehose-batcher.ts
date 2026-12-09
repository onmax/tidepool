import { log } from './log.ts'
import type { Db } from './db/client.ts'
import { getMeta, setMeta } from './db/meta.ts'

export interface FirehoseBatcherOptions {
  db: Db
  /** Flush period in ms. */
  flushMs: number
  /** A stored scan older than this is due another one. */
  rescanAfterMs: number
  /** The time of the last event whose sighting is stored, from `countedCursor`. A replayed
   *  event up to it is not counted again, but its domain is still offered to `enqueue`. */
  counted: number | null
  /** Hands a domain that is due a scan to the publisher. `false` means the publisher takes no
   *  more this flush: new sightings wait for a later one, and domains kept from a failed
   *  handoff stay pending. A throw keeps the domain and the ones after it for the next flush. */
  enqueue: (domain: string) => boolean | Promise<boolean>
  /** Stores the cursor once every detection up to it is handed over. */
  saveCursor: (cursor: number) => Promise<void>
  now?: () => number
}

const COUNTED_KEY = 'firehose:counted'

/** The time, in microseconds, of the last event whose sighting a flush stored. */
export async function countedCursor(db: Db): Promise<number | null> {
  const value = await getMeta(db, COUNTED_KEY)
  return value === null ? null : Number(value)
}

/**
 * Coalesces the Jetstream firehose into periodic writes. `record` is synchronous so the
 * socket handler never awaits the database. Every `flushMs` one transaction adds the counts
 * and moves the counted mark, then the domains that are due a scan go to `enqueue`, one flush
 * at a time.
 *
 * A domain seen several times in one window collapses into a single upsert that adds its
 * count, so a burst of posts costs one statement rather than one per post.
 *
 * Two marks make a restart safe. The counted mark commits with the counts, so a replay never
 * counts a sighting twice. The cursor is saved only when every due domain is handed over, so
 * a replay from it offers again the domains whose publish failed.
 */
export class FirehoseBatcher {
  readonly #db: Db
  readonly #flushMs: number
  readonly #rescanAfterMs: number
  readonly #enqueue: (domain: string) => boolean | Promise<boolean>
  readonly #saveCursor: (cursor: number) => Promise<void>
  readonly #now: () => number
  readonly #timer: ReturnType<typeof setInterval>
  #counts = new Map<string, number>()
  /** Domains whose sightings are stored but whose detection is not handed over yet. */
  #due = new Set<string>()
  #counted: number | null
  #cursor: number | null = null
  #inflight: Promise<void> | null = null

  constructor(opts: FirehoseBatcherOptions) {
    this.#db = opts.db
    this.#flushMs = opts.flushMs
    this.#rescanAfterMs = opts.rescanAfterMs
    this.#counted = opts.counted
    this.#enqueue = opts.enqueue
    this.#saveCursor = opts.saveCursor
    this.#now = opts.now ?? Date.now
    this.#timer = setInterval(() => void this.flush(), this.#flushMs)
    this.#timer.unref()
  }

  /** Count one sighting of `domain`; `timeUs` is the event's Jetstream timestamp. */
  record(domain: string, timeUs?: number): void {
    if (timeUs !== undefined && this.#counted !== null && timeUs <= this.#counted) this.#due.add(domain)
    else this.#counts.set(domain, (this.#counts.get(domain) ?? 0) + 1)
    if (timeUs !== undefined && (this.#cursor === null || timeUs > this.#cursor)) {
      this.#cursor = timeUs
    }
  }

  /** Latest cursor written or recorded, in microseconds. */
  latestCursor(): number | null {
    return this.#cursor
  }

  get pending(): number {
    return this.#counts.size + this.#due.size
  }

  stop(): void {
    clearInterval(this.#timer)
  }

  /** Writes one batch. Returns immediately if a flush is already running, so the timer
   *  can never start a second one on top of it. */
  async flush(): Promise<void> {
    if (this.#inflight) return this.#inflight
    if (this.pending === 0) return
    const batch = this.#counts
    const due = this.#due
    this.#counts = new Map()
    this.#due = new Set()
    this.#inflight = this.#write(batch, due).finally(() => { this.#inflight = null })
    return this.#inflight
  }

  /** For shutdown: waits out any in-flight write, then writes whatever is still held. */
  async drain(): Promise<void> {
    if (this.#inflight) await this.#inflight
    await this.flush()
  }

  async #write(batch: Map<string, number>, due: Set<string>): Promise<void> {
    const cursor = this.#cursor
    const now = this.#now()
    const counted = [...batch.keys()]
    try {
      if (batch.size > 0) {
        await this.#db.transaction(async (tx) => {
          await tx.query(`
            INSERT INTO domains (domain, first_seen_at, last_seen_at, seen_count)
            SELECT domain, first_seen_at, last_seen_at, seen_count
            FROM unnest($1::text[], $2::bigint[], $3::bigint[], $4::int[]) AS t(domain, first_seen_at, last_seen_at, seen_count)
            ON CONFLICT (domain) DO UPDATE SET
              last_seen_at = excluded.last_seen_at,
              seen_count = domains.seen_count + excluded.seen_count
          `, [counted, counted.map(() => now), counted.map(() => now), [...batch.values()]])
          if (cursor !== null) await setMeta(tx, COUNTED_KEY, String(cursor))
        })
        if (cursor !== null) this.#counted = cursor
      }
    }
    catch (err) {
      log.error('[firehose] flush failed; retrying on the next tick', err)
      for (const [domain, count] of batch) this.#counts.set(domain, (this.#counts.get(domain) ?? 0) + count)
      for (const domain of due) this.#due.add(domain)
      return
    }

    // The counts are stored, so from here a failure keeps only the domains to hand over.
    const domains = [...new Set([...due, ...counted])]
    try {
      const scans = await this.#db.query<{ domain: string, scanned_at: number }>(
        'SELECT domain, scanned_at::float8 AS scanned_at FROM scans WHERE domain = ANY($1)',
        [domains],
      )
      const scannedAt = new Map(scans.map(row => [row.domain, row.scanned_at]))
      for (const [index, domain] of domains.entries()) {
        const last = scannedAt.get(domain)
        if (last !== undefined && now - last < this.#rescanAfterMs) continue
        try {
          if (await this.#enqueue(domain)) continue
          const kept = domains.slice(index).filter(rest => due.has(rest))
          if (kept.length === 0) break
          for (const rest of kept) this.#due.add(rest)
          return
        }
        catch (err) {
          log.error(`[firehose] publish failed for ${domain}; retrying on the next tick`, err)
          for (const rest of domains.slice(index)) this.#due.add(rest)
          return
        }
      }
      if (cursor !== null) await this.#saveCursor(cursor)
    }
    catch (err) {
      log.error('[firehose] flush failed after the counts were stored', err)
      for (const domain of domains) this.#due.add(domain)
    }
  }
}
