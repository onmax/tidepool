import { handleBlueskyReply } from './bluesky.ts'
import { handleDiscordReply } from './discord.ts'
import type { Messages, PipelineDeps } from './types.ts'

/**
 * Responds to a mention from the stored scan when it is fresh enough. Otherwise it queues
 * detection, and the post-scan flush sends the reply.
 */
export function handleReply(message: Messages['reply'], deps: PipelineDeps): Promise<void> {
  return message.channel === 'discord' ? handleDiscordReply(message, deps) : handleBlueskyReply(message, deps)
}
