import { useChannel } from 'vite-hub/channels/server'
import { defineSchedule } from 'vite-hub/schedule'
import { config } from '../lib/config.ts'
import { getMeta, setMeta } from '../lib/db/meta.ts'
import { db } from '../lib/db/vitehub.ts'

const CURSOR_KEY = 'bluesky_mentions_cursor'

// The firehose misses a mention when the Daemon is down. This reads the mention notifications
// since the last run and gives each to the Channel, which skips a post that it already ran.
export default defineSchedule({
  cron: '*/5 * * * *',
  handler: async () => {
    if (!config.bluesky.handle) return
    const cursor = await getMeta(db, CURSOR_KEY)
    // The first run starts the cursor at now, so it never answers mentions from before the deploy.
    if (!cursor) return setMeta(db, CURSOR_KEY, new Date().toISOString())
    const [error, pulled] = await useChannel('bluesky').pull({ cursor })
    if (error) throw error
    if (pulled.cursor) await setMeta(db, CURSOR_KEY, pulled.cursor)
  },
})
