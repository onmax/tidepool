import { defineQueue } from 'vite-hub/queue'
import { handleCapture, PIPELINE_RETRIES, type Messages } from '../lib/pipeline/index.ts'
import { publish } from '../lib/publish.ts'

export default defineQueue<Messages['capture']>({
  concurrency: 2,
  retries: PIPELINE_RETRIES,
  run: ({ payload, attempts }) => handleCapture(payload, { publish, lastAttempt: attempts > PIPELINE_RETRIES.limit }),
})
