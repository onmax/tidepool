import { HTTPError } from 'nitro/h3'
import { defineForm } from 'vite-hub/forms'
import { getScan, recordDomainSeen } from '../lib/store.ts'
import { queueSubmit, SubmitSchema } from '../lib/submit.ts'
import { publish } from '../lib/publish.ts'

/** The dashboard's submit form: public, 5 per minute per address, nothing stored. */
export default defineForm({
  schema: SubmitSchema,
  store: false,
  rateLimit: { limit: 5, window: '1m' },
  onSubmit: async ({ data }) => {
    try {
      return await queueSubmit(data.url, { publish, getScan, recordDomainSeen })
    }
    catch (error) {
      console.error('[submit] could not queue', error)
      throw new HTTPError({ status: 502, message: 'could not queue the scan' })
    }
  },
})
