import { defineDaemon } from 'vite-hub/daemon'
import { config } from '../lib/config.ts'
import { db } from '../lib/db/vitehub.ts'
import { getMeta } from '../lib/db/meta.ts'
import { canonicalDomain, normaliseUrl, shouldSkipDomain } from '../lib/domains.ts'
import { extractTrigger, extractUrls } from '../lib/extract.ts'
import { FirehoseBatcher } from '../lib/firehose-batcher.ts'
import { resumableCursor, startJetstream } from '../lib/jetstream.ts'
import { log } from '../lib/log.ts'
import { getAgent } from '../lib/notify/bluesky-client.ts'
import { publishFirehoseDetect, publishReplyTrigger } from '../lib/pipeline/firehose.ts'
import type { Messages } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'
import { claimBudget, setDb } from '../lib/store.ts'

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

    const selfDid = await getAgent().then(agent => agent?.session?.did ?? null).catch(() => null)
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
