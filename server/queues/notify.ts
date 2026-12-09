import { defineQueue } from 'vite-hub/queue'
import { handleNotify, PIPELINE_RETRIES, type Messages } from '../lib/pipeline/index.ts'

export default defineQueue<Messages['notify']>({
  concurrency: 1,
  retries: PIPELINE_RETRIES,
  run: ({ payload }) => handleNotify(payload),
})
