import { defineChannel } from 'vite-hub/channels'
import { discord } from 'vite-hub/channels/adapters'
import { onDiscordMention } from '../lib/pipeline/discord.ts'
import { publish } from '../lib/publish.ts'

// A mention with a link queues one scan, and the reply queue answers in the same thread. No
// Agent runs: reading a link needs no model, and public text would reach one.
export default defineChannel({
  adapter: discord(),
  on: { mention: event => onDiscordMention(event.data, publish) },
})
