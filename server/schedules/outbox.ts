import { defineSchedule } from 'vite-hub/schedule'
import { sweepOutbox } from '../lib/pipeline/index.ts'
import { sweepPendingReplies } from '../lib/pipeline/replies.ts'
import { publish } from '../lib/publish.ts'

// Vercel Hobby only runs a schedule once a day. Override per host with
// `vitehub.schedule.cron.outbox` in nuxt.config.ts.
export default defineSchedule({
  cron: '*/5 * * * *',
  // Publishes the outbox rows left unpublished, then answers the replies left pending.
  run: async () => ({ outbox: await sweepOutbox(publish), replies: await sweepPendingReplies(publish) }),
})
