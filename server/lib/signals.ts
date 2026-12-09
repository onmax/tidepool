import * as v from 'valibot'
import type { Signal } from '#shared/api'

const SignalsSchema = v.array(v.object({ name: v.string(), weight: v.number(), detail: v.optional(v.string()) }))

/** The detection signals in the `scans.signals` jsonb column. A value of another shape gives no signals. */
export function parseSignals(value: unknown): Signal[] {
  const result = v.safeParse(SignalsSchema, value)
  return result.success ? result.output : []
}
