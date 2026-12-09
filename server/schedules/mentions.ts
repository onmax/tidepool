import { useChannel } from 'vite-hub/channels/server'
import { defineSchedule } from 'vite-hub/schedule'
import { config } from '../lib/config.ts'

// The firehose misses a mention when the Daemon is down. This reads the mention notifications
// since the last run and gives each to the Channel, which keeps the cursor and skips a post that it already ran.
export default defineSchedule({
  cron: '*/5 * * * *',
  run: async () => {
    if (!config.bluesky.handle) return
    const [error] = await useChannel('bluesky').pull()
    if (error) throw error
  },
})
