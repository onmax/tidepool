import { config } from './config.ts'
import { claimBudget } from './store.ts'

const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS

/** True while the firehose may still publish a detection this hour. */
export function claimDetectSlot(now = Date.now()): Promise<boolean> {
  return claimBudget('detect', config.maxDetectsPerHour, HOUR_MS, now)
}

/** True while a capture with a vision call may still run today. */
export function claimVisionSlot(now = Date.now()): Promise<boolean> {
  return claimBudget('vision', config.maxVisionPerDay, DAY_MS, now)
}
