import * as v from 'valibot'
import { errorMessage } from '../errors.ts'
import { log } from '../log.ts'
import {
  enqueueOutbox,
  lockDueOutbox,
  markOutboxFailed,
  markOutboxPublished,
  pruneOutbox,
  unpublishedOutbox,
  withTransaction,
  type OutboxCursor,
  type OutboxRow,
} from '../store.ts'
import { idempotencyKey } from './keys.ts'
import type { Messages, Publisher, Topic } from './types.ts'

/** A message one handler passes to the next, with its deduplication key. */
export type Handoff = { [T in Topic]: { topic: T, message: Messages[T], idempotencyKey: string } }[Topic]

const TOPICS = ['detect', 'capture', 'notify', 'reply'] as const

const MESSAGE_SCHEMAS: { [T in Topic]: v.GenericSchema<Messages[T]> } = {
  detect: v.object({ domain: v.string(), reason: v.picklist(['firehose', 'submit', 'reply', 'redirect', 'rescan']), via: v.optional(v.array(v.string())), notify: v.optional(v.literal(false)) }),
  capture: v.object({ domain: v.string(), scannedAt: v.number(), finalUrl: v.string(), candidateOgImage: v.nullable(v.string()), via: v.optional(v.array(v.string())), notify: v.optional(v.literal(false)), submitted: v.optional(v.literal(true)), recapture: v.optional(v.literal(true)) }),
  notify: v.object({ domain: v.string() }),
  reply: v.union([
    v.object({ via: v.literal('discord'), messageId: v.string(), thread: v.string(), authorId: v.string(), domain: v.string() }),
    v.object({ via: v.optional(v.literal('bluesky')), postUri: v.string(), postCid: v.string(), rootUri: v.string(), rootCid: v.string(), authorDid: v.string(), domain: v.string() }),
  ]),
}

/** The message that a stored outbox row holds. Throws when the row does not match its topic. */
function storedHandoff(row: OutboxRow): Handoff {
  const topic = v.parse(v.picklist(TOPICS), row.topic)
  const message = v.parse(MESSAGE_SCHEMAS[topic], JSON.parse(row.payload))
  // SAFETY: `message` passed the schema of `topic`, and TypeScript cannot correlate the two halves of a union.
  return { topic, message, idempotencyKey: row.idempotency_key } as Handoff
}

export function handoff<T extends Topic>(topic: T, message: Messages[T], now: number, once = false): Extract<Handoff, { topic: T }> {
  // SAFETY: `topic` and `message` come from the same `T`, so the object is the `T` member of `Handoff`.
  return { topic, message, idempotencyKey: idempotencyKey(topic, message, now, once) } as Extract<Handoff, { topic: T }>
}

/**
 * Writes the outbox row for `next`. Call it inside the transaction that commits the state
 * the handoff follows from, then `publishHandoff` once that transaction has committed.
 */
export function stageHandoff(next: Handoff, now: number): Promise<void> {
  return enqueueOutbox({ topic: next.topic, payload: JSON.stringify(next.message), idempotencyKey: next.idempotencyKey }, now)
}

/** Publishes a staged handoff. A failed send is recorded on its row and rethrown. */
export function publishHandoff(publish: Publisher, next: Handoff, now: number): Promise<void> {
  return deliver(publish, next.topic, next.message, next.idempotencyKey, now)
}

/** Publishes the rows for `keys` that are still unpublished, as stored. Returns how many. */
export async function publishPendingHandoffs(publish: Publisher, keys: string[], now: number): Promise<number> {
  const rows = await unpublishedOutbox(keys)
  for (const row of rows) {
    log.info(`[outbox] republishing ${row.idempotency_key}`)
    const next = storedHandoff(row)
    await deliver(publish, next.topic, next.message, next.idempotencyKey, now)
  }
  return rows.length
}

async function deliver(publish: Publisher, topic: Topic, message: Messages[Topic], key: string, now: number): Promise<void> {
  try {
    await publish.send(topic, message, { idempotencyKey: key })
  }
  catch (err) {
    await markOutboxFailed(key, errorMessage(err), now).catch((markErr: unknown) => {
      log.warn(`[outbox] could not record the failure of ${key}: ${errorMessage(markErr)}`)
    })
    throw err
  }
  await markOutboxPublished(key, now).catch((err: unknown) => {
    log.warn(`[outbox] ${key} was published but could not be marked: ${errorMessage(err)}`)
  })
}

export const OUTBOX_MIN_AGE_MS = 60_000
export const OUTBOX_BATCH_SIZE = 50
const OUTBOX_MAX_BATCHES = 20
export const OUTBOX_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
/** A row that failed this many times is not sent again. The prune deletes it after the retention time. */
export const OUTBOX_MAX_ATTEMPTS = 10

export interface SweepResult {
  published: number
  failed: number
  pruned: number
}

/**
 * Publishes due outbox rows older than a minute, oldest first, in locked batches, then
 * deletes rows published or given up more than a week ago. A failed row waits for its
 * own retry time and does not stop the rows after it.
 */
export async function sweepOutbox(publish: Publisher, now = Date.now()): Promise<SweepResult> {
  const result: SweepResult = { published: 0, failed: 0, pruned: 0 }
  let cursor: OutboxCursor | null = null
  for (let batch = 0; batch < OUTBOX_MAX_BATCHES; batch++) {
    const done: boolean = await withTransaction(async () => {
      const rows = await lockDueOutbox({ before: now - OUTBOX_MIN_AGE_MS, now, maxAttempts: OUTBOX_MAX_ATTEMPTS, limit: OUTBOX_BATCH_SIZE, cursor })
      for (const row of rows) {
        cursor = { createdAt: row.created_at, id: row.id }
        try {
          await deliverRow(publish, row, now)
          result.published++
        }
        catch (err) {
          result.failed++
          log.warn(`[outbox] could not publish ${row.idempotency_key}: ${errorMessage(err)}`)
        }
      }
      return rows.length < OUTBOX_BATCH_SIZE
    })
    if (done) break
  }
  result.pruned = await pruneOutbox(now - OUTBOX_RETENTION_MS, OUTBOX_MAX_ATTEMPTS)
  return result
}

async function deliverRow(publish: Publisher, row: OutboxRow, now: number): Promise<void> {
  let next: Handoff
  try {
    next = storedHandoff(row)
  }
  catch (err) {
    await markOutboxFailed(row.idempotency_key, `invalid row: ${errorMessage(err)}`, now)
    throw err
  }
  await deliver(publish, next.topic, next.message, next.idempotencyKey, now)
}
