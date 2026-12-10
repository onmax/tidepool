/** Queue pipeline handlers. Every handler reads and writes through the store. */
import type { QueueRetries } from 'vite-hub/queue'

export type { BlueskyReplyMessage, Job, Messages, PipelineDeps, PublishOptions, Publisher, Topic } from './types.ts'
export { handleCapture } from './capture.ts'
export { handleDetect } from './detect.ts'
export { idempotencyKey, job } from './keys.ts'
export { handleNotify } from './notify.ts'
export { handleReply } from './reply.ts'

/** Every pipeline Queue retries 9 times over about 20 minutes, then gives up. */
export const PIPELINE_RETRIES = { limit: 9, delay: '5s', backoff: 'exponential', maxDelay: '5m' } as const satisfies QueueRetries
