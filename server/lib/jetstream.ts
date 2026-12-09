import { config } from './config.ts'
import { log } from './log.ts'
import * as v from 'valibot'
import { JetstreamEventSchema, type JetstreamEvent } from './extract.ts'

export interface JetstreamOptions {
  onEvent: (event: JetstreamEvent) => void
  signal?: AbortSignal
  /** Cursor (microseconds) that the Daemon state held at boot, if one was stored. */
  cursor?: number | null
  /** Latest cursor this process has seen; preferred over `cursor` once it has one. */
  getCursor?: () => number | null
}

const POST_COLLECTION = 'app.bsky.feed.post'

/** Cursors older than this are ignored: replaying a day of firehose isn't worth it. */
export const CURSOR_MAX_AGE_MS = 24 * 60 * 60 * 1000

/** Resume point for a stored cursor value, or null when it is missing, unusable, or stale. */
export function resumableCursor(saved: number | null | undefined, now = Date.now()): number | null {
  if (saved == null || !Number.isFinite(saved) || saved <= 0) return null
  if (now - saved / 1000 > CURSOR_MAX_AGE_MS) return null
  return saved
}

/**
 * Subscription URL for a cursor in microseconds (null = live tail). The stored cursor marks
 * events that were handed over, and the batcher skips counts it already stored, so a resume
 * needs no rewind.
 */
export function jetstreamUrl(base: string, cursor: number | null): string {
  const url = new URL(base)
  url.searchParams.set('wantedCollections', POST_COLLECTION)
  if (cursor !== null) {
    url.searchParams.set('cursor', String(Math.floor(cursor)))
  }
  return url.toString()
}

export function startJetstream({ onEvent, signal, cursor = null, getCursor }: JetstreamOptions): void {
  let backoff = 1000
  let stopped = false
  let socket: WebSocket | null = null

  signal?.addEventListener('abort', () => {
    stopped = true
    try { socket?.close() } catch { /* noop */ }
  }, { once: true })

  const connect = () => {
    if (stopped) return
    const live = getCursor?.() ?? null
    const url = jetstreamUrl(config.jetstreamUrl, live ?? cursor)
    log.info(`[jetstream] connecting to ${url}`)

    const ws = new WebSocket(url)
    socket = ws

    ws.addEventListener('open', () => {
      log.success('[jetstream] connected')
      backoff = 1000
    })

    ws.addEventListener('message', (event) => {
      const data = typeof event.data === 'string' ? event.data : null
      if (!data) return
      let parsed: JetstreamEvent
      try {
        parsed = v.parse(JetstreamEventSchema, JSON.parse(data))
      } catch {
        return
      }
      if (parsed.commit.operation !== 'create') return
      if (parsed.commit.collection !== POST_COLLECTION) return
      try {
        onEvent(parsed)
      } catch (err) {
        log.error('[jetstream] onEvent threw', err)
      }
    })

    ws.addEventListener('close', (event) => {
      if (stopped) return
      log.warn(`[jetstream] closed (${event.code}); reconnecting in ${backoff}ms`)
      setTimeout(connect, backoff)
      backoff = Math.min(backoff * 2, 30_000)
    })

    ws.addEventListener('error', (err) => {
      log.error('[jetstream] socket error', 'message' in err ? err.message : err)
    })
  }

  connect()
}
