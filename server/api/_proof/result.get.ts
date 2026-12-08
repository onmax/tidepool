import * as v from 'valibot'
import { createError, defineEventHandler, getQuery } from 'nuxt/server'
import { db } from '~~/server/lib/db/vitehub.ts'

interface Span { start: number, end: number }

export default defineEventHandler(async (event) => {
  const id = String(getQuery(event).id ?? '')
  if (!/^[0-9a-f-]{36}$/.test(id)) throw createError({ status: 400, message: 'missing id' })
  const rows = await db.query<{ key: string, value: string }>(
    'SELECT key, value FROM meta WHERE key LIKE $1 ORDER BY key',
    [`proof:${id}:%`],
  )
  const RunSchema = v.object({ at: v.optional(v.number()), start: v.optional(v.number()), end: v.optional(v.number()) })
  const runs = rows.map(row => ({ run: Number(row.key.split(':')[2]), ...v.parse(RunSchema, JSON.parse(row.value)) }))
  const spans = runs.filter((run): run is typeof run & Span => run.start !== undefined && run.end !== undefined)
  // The most spans that are open at the same time.
  const edges = spans.flatMap(({ start, end }) => [[start, 1], [end, -1]] as const)
  edges.sort((a, b) => a[0] - b[0] || a[1] - b[1])
  let open = 0
  let peakOverlap = 0
  for (const [, step] of edges) peakOverlap = Math.max(peakOverlap, open += step)
  return { id, runs, peakOverlap }
})
