import * as v from 'valibot'
import type { Signal } from '#shared/api'

const SignalsSchema = v.array(v.object({ name: v.string(), weight: v.number(), detail: v.optional(v.string()) }))

/** The detection signals stored as JSON in `scans.signals`. A value that does not parse gives no signals. */
export function parseSignals(raw: string): Signal[] {
  try {
    const result = v.safeParse(SignalsSchema, JSON.parse(raw))
    return result.success ? result.output : []
  }
  catch {
    return []
  }
}
