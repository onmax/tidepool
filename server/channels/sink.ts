import { defineChannel } from 'vite-hub/channels'
import { recordNotification } from '../lib/store.ts'

// The only place a hit goes. It writes a `notifications` row and posts nowhere.
export default defineChannel({
  adapter: {
    kind: 'sink',
    async send(hit: { domain: string }) {
      await recordNotification(hit.domain, 'sink')
      return { id: hit.domain }
    },
  },
})
