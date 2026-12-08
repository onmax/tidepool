import { HTTPError } from 'nitro/h3'
import { defineForm } from 'vite-hub/forms'
import { getScan, recordDomainSeen } from '../lib/store.ts'
import { queueSubmit, SubmitSchema } from '../lib/submit.ts'
import { publish } from '../lib/publish.ts'
import { log } from '../lib/log.ts'

/**
 * The dashboard's submit form. It is public: Rate Limit allows 5 submissions per minute per
 * address, and the detect and vision budgets cap the scan work behind it. `store: false`: see PINS.md.
 */
export default defineForm({
  schema: SubmitSchema,
  store: false,
  onSubmit: async ({ data }) => {
    try {
      return await queueSubmit(data.url, { publish, getScan, recordDomainSeen })
    }
    catch (error) {
      log.error('[submit] could not queue', error)
      throw new HTTPError({ status: 502, message: 'could not queue the scan' })
    }
  },
})
