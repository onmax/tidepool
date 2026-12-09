import { defineCachedHandler } from 'nitro/cache'
import { getQuery } from 'nuxt/server'
import type { RecentResponse } from '#shared/api'
import { db } from '../lib/db/vitehub.ts'

/** Allowlist mapping URL-friendly sort names to SQL fragments. */
const SORTS = new Map([
  ['last_seen', 'd.last_seen_at'],
  ['first_seen', 'd.first_seen_at'],
  ['seen_count', 'd.seen_count'],
  ['scanned_at', 's.scanned_at'],
  ['confidence', 's.confidence'],
])

const FILTERS = new Set(['all', 'nuxt', 'not-nuxt', 'error', 'pending'])

/** The query parameters, with each one that is not allowed replaced by its default. */
function recentParams(eventQuery: ReturnType<typeof getQuery>): { limit: number, sortKey: string, sortCol: string, order: 'ASC' | 'DESC', filter: string } {
  const limit = Math.min(200, Math.max(1, Math.trunc(Number(eventQuery.limit)) || 100))
  const sort = typeof eventQuery.sort === 'string' ? SORTS.get(eventQuery.sort) : undefined
  const order = typeof eventQuery.order === 'string' && eventQuery.order.toLowerCase() === 'asc' ? 'ASC' : 'DESC'
  const filter = typeof eventQuery.filter === 'string' && FILTERS.has(eventQuery.filter) ? eventQuery.filter : 'all'
  return sort
    ? { limit, sortKey: String(eventQuery.sort), sortCol: sort, order, filter }
    : { limit, sortKey: 'last_seen', sortCol: 'd.last_seen_at', order, filter }
}

export default defineCachedHandler(async (event): Promise<RecentResponse> => {
  const { limit, sortKey, sortCol, order, filter } = recentParams(getQuery(event))
  // Push unscanned rows to the end regardless of direction when sorting by a scans column.
  const orderClause = sortCol.startsWith('s.')
    ? `${sortCol} IS NULL, ${sortCol} ${order}, d.last_seen_at DESC`
    : `${sortCol} ${order}`

  let where = '1 = 1'
  switch (filter) {
    case 'nuxt': where = 's.is_nuxt'; break
    case 'not-nuxt': where = 'NOT s.is_nuxt'; break
    case 'error': where = 's.error IS NOT NULL'; break
    case 'pending': where = 's.domain IS NULL'; break
  }

  const rows = await db.query<{
    domain: string
    first_seen_at: number
    last_seen_at: number
    seen_count: number
    is_nuxt: boolean | null
    nuxt_version: string | null
    confidence: number | null
    scanned_at: number | null
    error: string | null
  }>(`
    SELECT d.domain, d.first_seen_at::float8 AS first_seen_at, d.last_seen_at::float8 AS last_seen_at, d.seen_count,
           s.is_nuxt, s.nuxt_version, s.confidence, s.scanned_at::float8 AS scanned_at, s.error
    FROM domains d
    LEFT JOIN scans s ON s.domain = d.domain
    WHERE ${where}
    ORDER BY ${orderClause}
    LIMIT $1
  `, [limit])

  return {
    sort: sortKey,
    order: order.toLowerCase(),
    filter,
    rows: rows.map(r => ({
      domain: r.domain,
      firstSeenAt: r.first_seen_at,
      lastSeenAt: r.last_seen_at,
      seenCount: r.seen_count,
      scanned: r.scanned_at !== null,
      isNuxt: r.is_nuxt === true,
      version: r.nuxt_version,
      confidence: r.confidence,
      scannedAt: r.scanned_at,
      error: r.error,
    })),
  }
}, {
  swr: true,
  maxAge: 1,
  // The cached handler strips the query string from the request it passes to the handler
  // unless the parameters are listed here.
  allowQuery: ['limit', 'sort', 'order', 'filter'],
  // Built from the checked parameters, so a request cannot mint a cache entry per raw query.
  getKey: (event) => {
    const { limit, sortKey, order, filter } = recentParams(getQuery(event))
    return `recent:${limit}:${sortKey}:${order}:${filter}`
  },
})
