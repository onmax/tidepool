import { defineChannel } from 'vite-hub/channels'
import { bluesky } from 'vite-hub/channels/adapters'
import { config } from '../lib/config.ts'
import { onBlueskyMention } from '../lib/pipeline/bluesky.ts'
import { publish } from '../lib/publish.ts'

// Every mention is recorded. Only a mention from an allow-listed DID queues a reply, and the
// adapter refuses a reply to any other DID even if the handler is wrong.
export default defineChannel({
  adapter: bluesky({ connection: 'bluesky', replyTo: { dids: () => config.bluesky.replyAllowDids } }),
  on: { mention: event => onBlueskyMention(event.data, publish) },
})
