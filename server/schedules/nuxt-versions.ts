import { defineSchedule } from 'vite-hub/schedule'
import { ingestNuxtVersions } from '../lib/ingest/nuxt-versions.ts'
import { db } from '../lib/db/vitehub.ts'

export default defineSchedule({
  cron: '0 4 * * *',
  handler: () => ingestNuxtVersions(db),
})
