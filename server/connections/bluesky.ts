import { defineConnection } from 'vite-hub/connections'
import { bluesky } from 'vite-hub/connections/bluesky'
import { config } from '../lib/config.ts'

// `vitehub connections set-key bluesky` signs in with an app password and stores it only when
// the session belongs to BLUESKY_HANDLE. Any other account fails with CONNECTIONS_KEY_REJECTED.
export default defineConnection({
  provider: bluesky({ handle: () => config.bluesky.handle }),
  access: { server: { read: true, write: ['atproto.repo.createRecord', 'atproto.repo.uploadBlob'] } },
})
