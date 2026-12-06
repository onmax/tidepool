import * as v from 'valibot'
import { defineOperation } from 'vite-hub/operations'
import { publish } from '../../lib/publish.ts'
import { getScan, recordDomainSeen } from '../../lib/store.ts'
import { queueSubmit, SubmitSchema } from '../../lib/submit.ts'

export default defineOperation({
  description: 'Submit a site for a scan. A domain that was scanned recently is not queued again.',
  kind: 'write',
  input: v.object({ url: v.string() }),
  cli: { positional: ['url'] },
  run: async (input) => {
    const { url: domain } = v.parse(SubmitSchema, input)
    return await queueSubmit(domain, { publish, getScan, recordDomainSeen })
  },
})
