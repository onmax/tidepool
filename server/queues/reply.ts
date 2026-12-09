import { defineQueue } from 'vite-hub/queue'
import { handleReply, PIPELINE_RETRIES, type Messages } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'

export default defineQueue<Messages['reply']>({
  concurrency: 2,
  retries: PIPELINE_RETRIES,
  run: ({ payload }) => handleReply(payload, { publish }),
})
