// TODO(V1): ViteHub has no Daemon yet. This file is written against plan section 4.1
// (`vite-hub/daemon`) and stays out of `server/`, so Nuxt neither builds nor types it.
// When V1 lands, move it to `server/daemons/firehose.ts`.
import { defineDaemon } from 'vite-hub/daemon'
import { claimDetectSlot } from '../../server/lib/budget.ts'
import { config } from '../../server/lib/config.ts'
import { db } from '../../server/lib/db/vitehub.ts'
import { getMeta } from '../../server/lib/db/meta.ts'
import { canonicalDomain, normaliseUrl, shouldSkipDomain } from '../../server/lib/domains.ts'
import { extractTrigger, extractUrls } from '../../server/lib/extract.ts'
import { FirehoseBatcher } from '../../server/lib/firehose-batcher.ts'
import { resumableCursor, startJetstream } from '../../server/lib/jetstream.ts'
import { log } from '../../server/lib/log.ts'
import { getSelfDid } from '../../server/lib/notify/bluesky-client.ts'
import { publishFirehoseDetect, publishReplyTrigger } from '../../server/lib/pipeline/firehose.ts'
import type { Messages } from '../../server/lib/pipeline/index.ts'
import { publish } from '../../server/lib/publish.ts'
import { setDb } from '../../server/lib/store.ts'

/**
 * Canonical, skip-filtered, deduped domain list extracted from a Bluesky post's URLs.
 * Shared between the firehose path (publish every domain new to the scan window) and the
 * trigger path (target list for user-requested replies) so both apply the same filters.
 */
function domainsFromUrls(urls: string[]): Set<string> {
  const out = new Set<string>()
  for (const raw of urls) {
    const normalised = normaliseUrl(raw)
    if (!normalised) continue
    if (shouldSkipDomain(normalised.hostname) || shouldSkipDomain(normalised.registrable)) continue
    out.add(canonicalDomain(normalised.hostname))
  }
  return out
}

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
      const tracked = promise.catch(err => log.error('[firehose] publish failed:', (err as Error).message))
      inflight.add(tracked)
      void tracked.finally(() => inflight.delete(tracked))
    }

    const batcher = new FirehoseBatcher({
      db,
      flushMs: config.firehoseFlushMs,
      rescanAfterMs: config.rescanAfterMs,
      enqueue: async (domain) => {
        if (await claimDetectSlot()) track(publishFirehoseDetect(publish, domain, Date.now()))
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
    })

    const selfDid = await getSelfDid().catch(() => null)
    const cursor = resumableCursor(await getMeta(db, 'jetstream_cursor'))
    startJetstream({
      signal,
      cursor,
      getCursor: () => batcher.latestCursor(),
      onEvent: (event) => {
        const record = event.commit?.record
        if (!record) return
        const urls = extractUrls(record)
        if (urls.length === 0) return
        for (const domain of domainsFromUrls(urls)) batcher.record(domain, event.time_us)

        // Posts that @-mention the bot get a reply. Without Bluesky credentials `selfDid`
        // is null and `extractTrigger` finds nothing.
        const trigger = extractTrigger(event, selfDid)
        if (!trigger) return
        for (const domain of domainsFromUrls(trigger.urls)) {
          const message: Messages['reply'] = {
            postUri: trigger.post.uri,
            postCid: trigger.post.cid,
            rootUri: trigger.post.rootUri,
            rootCid: trigger.post.rootCid,
            authorDid: trigger.post.authorDid,
            domain,
          }
          track(publishReplyTrigger(publish, message, Date.now()))
        }
      },
    })
    await untilAborted(signal)
  },
})
