import { useChannel } from 'vite-hub/channels/server'
import { defineDaemon } from 'vite-hub/daemon'
import { config } from '../lib/config.ts'
import { db } from '../lib/db/vitehub.ts'
import { getMeta } from '../lib/db/meta.ts'
import { domainsFromUrls } from '../lib/domains.ts'
import { extractMentionDids, extractUrls } from '../lib/extract.ts'
import { FirehoseBatcher } from '../lib/firehose-batcher.ts'
import { resumableCursor, startJetstream } from '../lib/jetstream.ts'
import { log } from '../lib/log.ts'
import { publishFirehoseDetect } from '../lib/pipeline/firehose.ts'
import { publish } from '../lib/publish.ts'
import { errorMessage } from '../lib/errors.ts'
import { claimBudget, setDb } from '../lib/store.ts'

function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
}

export default defineDaemon<{ cursor: number | null }>({
  shutdownTimeout: '25s',
  memory: '1GB',
  async run({ signal, state, onStop }) {
    // Safety switch: with FIREHOSE_ENABLED=0 the Daemon idles and reads nothing.
    if (!config.firehoseEnabled) {
      log.info('[firehose] FIREHOSE_ENABLED=0; not reading Jetstream')
      await untilAborted(signal)
      return
    }

    setDb(db)
    const inflight = new Set<Promise<void>>()
    const track = (promise: Promise<void>): void => {
      const tracked = promise.catch(err => log.error('[firehose] publish failed:', errorMessage(err)))
      inflight.add(tracked)
      void tracked.finally(() => inflight.delete(tracked))
    }

    const batcher = new FirehoseBatcher({
      db,
      flushMs: config.firehoseFlushMs,
      rescanAfterMs: config.rescanAfterMs,
      enqueue: async (domain) => {
        // At most `maxDetectsPerHour` detections an hour.
        if (await claimBudget('detect', config.maxDetectsPerHour, 60 * 60 * 1000, Date.now())) track(publishFirehoseDetect(publish, domain, Date.now()))
      },
    })
    // The cursor lives in `meta.jetstream_cursor`, written by the batcher on each flush.
    // The Daemon state mirrors it for `vitehub daemon get`.
    const mirror = setInterval(() => void state.set({ cursor: batcher.latestCursor() }), 10_000)
    onStop(async () => {
      clearInterval(mirror)
      batcher.stop()
      await batcher.drain()
      await Promise.allSettled([...inflight])
      await state.set({ cursor: batcher.latestCursor() })
    })

    const cursor = resumableCursor(await getMeta(db, 'jetstream_cursor'))
    startJetstream({
      signal,
      cursor,
      getCursor: () => batcher.latestCursor(),
      onEvent: (event) => {
        const record = event.commit.record
        if (!record) return
        const urls = extractUrls(record)
        if (urls.length === 0) return
        for (const domain of domainsFromUrls(urls)) batcher.record(domain, event.time_us)

        // The Bluesky Channel keeps the posts that mention the Connection account. Without
        // BLUESKY_HANDLE the app has no account, and a post that mentions nobody is not a
        // candidate, so neither one costs a call.
        if (!config.bluesky.handle || extractMentionDids(record).length === 0) return
        track(useChannel('bluesky').receive(event).then(([error]) => {
          if (error) log.warn(`[firehose] bluesky receive failed: ${error.message}`)
        }))
      },
    })
    await untilAborted(signal)
  },
})
