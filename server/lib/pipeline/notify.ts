import { useChannel } from 'vite-hub/channels/server'
import { getScan } from '../store.ts'
import type { Messages } from './types.ts'

/**
 * Notification handler: records a confirmed hit in the `sink` Channel. The sink writes a
 * `notifications` row and posts nowhere. The Channel keeps the send key, so a duplicate
 * delivery writes the row once.
 */
export async function handleNotify(message: Messages['notify']): Promise<void> {
  const { domain } = message
  const scan = await getScan(domain)
  if (!scan || scan.is_nuxt !== 1) return
  const [error] = await useChannel('sink').send({ domain }, { idempotencyKey: `hit:${domain}` })
  if (error) throw error
}
