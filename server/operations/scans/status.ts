import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { domainReport } from '~~/server/lib/reports.ts'
import { toDomain } from '~~/server/lib/submit.ts'

export default defineOperation({
  description: 'Show the stored scan, sightings, notifications and Tranco rank of one domain.',
  kind: 'read',
  input: v.object({ domain: v.string() }),
  cli: { positional: ['domain'] },
  run: async ({ domain: raw }) => {
    const domain = toDomain(raw)
    const { scan, seen, notifications, rank } = await domainReport(domain)
    return { domain, scan: scan ?? null, seen: seen ?? null, notifications, rank }
  },
})
