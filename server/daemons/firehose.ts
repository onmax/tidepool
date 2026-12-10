import * as v from 'valibot'
import { useChannel } from 'vite-hub/channels/server'
import { defineDaemon } from 'vite-hub/daemon'
import { config } from '../lib/config.ts'
import { domainsFromUrls } from '../lib/domains.ts'
import { extractMentionDids, extractUrls, PostRecordSchema } from '../lib/extract.ts'
import { log } from '../lib/log.ts'
import { recordFirehoseBatch } from '../lib/pipeline/firehose.ts'
import { publish } from '../lib/publish.ts'

function untilAborted(signal: AbortSignal): Promise<void> {
  return new Promise(resolve => signal.addEventListener('abort', () => resolve(), { once: true }))
}

export default defineDaemon({
  shutdownTimeout: '25s',
  memory: '1GB',
  async run({ signal }) {
    // Safety switch: with FIREHOSE_ENABLED=0 the Daemon idles and reads nothing.
    if (!config.firehoseEnabled) {
      log.info('[firehose] FIREHOSE_ENABLED=0; not reading Jetstream')
      await untilAborted(signal)
      return
    }

    const bluesky = useChannel('bluesky')
    // The Channel keeps the cursor of each batch after `onEvents` resolves. A batch that throws
    // comes again on the next run, and the Daemon restarts with backoff.
    const [error] = await bluesky.firehose({
      collections: ['app.bsky.feed.post'],
      batchSize: 1000,
      batchWait: `${config.firehoseFlushMs}ms`,
      signal,
      async onEvents(events) {
        const counts = new Map<string, number>()
        const mentions: typeof events = []
        for (const event of events) {
          if (event.commit.operation !== 'create') continue
          const parsed = v.safeParse(PostRecordSchema, event.commit.record)
          if (!parsed.success) continue
          for (const domain of domainsFromUrls(extractUrls(parsed.output))) counts.set(domain, (counts.get(domain) ?? 0) + 1)
          // The Bluesky Channel keeps the posts that mention the Connection account. Without
          // BLUESKY_HANDLE the app has no account, and a post that mentions nobody is not a
          // candidate, so neither one costs a call.
          if (config.bluesky.handle && extractMentionDids(parsed.output).length > 0) mentions.push(event)
        }
        await recordFirehoseBatch(publish, counts, Date.now())
        // A mention that comes again is a `duplicate`, so a batch read twice replies once.
        for (const [mentionError] of await Promise.all(mentions.map(event => bluesky.receive(event)))) {
          if (mentionError) log.warn(`[firehose] bluesky receive failed: ${mentionError.message}`)
        }
      },
    })
    if (error) throw error
  },
})
