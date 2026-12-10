import { useQueueOutbox } from 'vite-hub/queue'
import { defineSchedule } from 'vite-hub/schedule'
import { sweepPendingReplies } from '../lib/pipeline/replies.ts'
import { publish } from '../lib/publish.ts'
import { pruneBudgets } from '../lib/store.ts'

/** Budget windows are an hour or a day long, so a window older than two days is over. */
const BUDGET_RETENTION_MS = 2 * 24 * 60 * 60 * 1000

// Vercel Hobby only runs a schedule once a day. Override per host with
// `vitehub.schedule.cron.outbox` in nuxt.config.ts.
export default defineSchedule({
  cron: '*/5 * * * *',
  // Sends the Queue outbox jobs left pending, answers the replies left pending, and deletes ended budget windows.
  run: async () => {
    const [error, outbox] = await useQueueOutbox().sweep()
    if (error) throw error
    return {
      outbox,
      replies: await sweepPendingReplies(publish),
      budgets: await pruneBudgets(Date.now() - BUDGET_RETENTION_MS),
    }
  },
})
