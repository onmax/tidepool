import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { publish } from '~~/server/lib/publish.ts'
import { getScan, recordDomainSeen } from '~~/server/lib/store.ts'
import { queueSubmit, toDomain } from '~~/server/lib/submit.ts'

export default defineOperation({
  description: 'Submit a site for a scan. A domain that was scanned recently is not queued again.',
  kind: 'write',
  // Not `url`: the CLI keeps `--url` for the address of the app.
  input: v.object({ domain: v.string() }),
  cli: { positional: ['domain'] },
  run: ({ domain }) => queueSubmit(toDomain(domain), { publish, getScan, recordDomainSeen }),
})
