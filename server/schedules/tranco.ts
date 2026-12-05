import { defineSchedule } from 'vite-hub/schedule'
import { ingestTranco } from '../lib/ingest/tranco.ts'
import { db } from '../lib/db/vitehub.ts'

export default defineSchedule({
  cron: '0 3 * * *',
  handler: () => ingestTranco(db),
})
