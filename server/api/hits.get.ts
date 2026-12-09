import { defineCachedFunction } from 'nitro/cache'
import { defineEventHandler, getQuery } from 'nuxt/server'
import type { HitsResponse } from '#shared/api'
import { db } from '../lib/db/vitehub.ts'
import { CDN_CACHE, HITS_MAX_PAGE, isCanonicalHitsQuery, parseHitsPage, parseHitsVersion } from '../lib/hits-query.ts'
import { parseSignals } from '../lib/signals.ts'
import type { ScanRow } from '../lib/store.ts'

const PAGE_SIZE = 30

// Allowlist of safe sort columns.
const SORTS = new Map([
  ['scanned_at', 's.scanned_at'],
  ['confidence', 's.confidence'],
  ['seen_count', 'd.seen_count'],
  ['rank', 't.rank'],
])

interface HitsParams {
  page: number
  version: string | null
  category: SiteCategory | null
  sortKey: string
  order: 'ASC' | 'DESC'
  q: string
}

async function queryHits ({ page, version, category, sortKey, order, q }: HitsParams): Promise<HitsResponse> {
  const sortCol = SORTS.get(sortKey) ?? 's.scanned_at'
  // Rank 1 = most popular, so the natural order is ascending; unranked rows go last.
  const isRank = sortKey === 'rank'
  const rankOrder = isRank ? (order === 'DESC' ? 'DESC' : 'ASC') : order
  const orderClause = isRank
    ? `${sortCol} IS NULL, ${sortCol} ${rankOrder}, s.scanned_at DESC`
    : `${sortCol} ${order}`

  // An image counts only with a moderation verdict: `imageSourcesFor` hides it otherwise.
  let where = `s.is_nuxt AND s.nsfw_label IS NOT NULL AND (s.screenshot_key IS NOT NULL OR s.og_image_key IS NOT NULL)`
  const params: unknown[] = []
  if (version) {
    if (version === 'unknown') {
      where += ` AND s.nuxt_version IS NULL`
    } else {
      params.push(version)
      where += ` AND s.nuxt_version = $${params.length}`
    }
  }

  if (category) {
    params.push(category)
    where += ` AND s.site_category = $${params.length}`
  }

  if (q) {
    const term = `%${q.replace(/[\\%_]/g, m => `\\${m}`).toLowerCase()}%`
    params.push(term)
    where += ` AND (LOWER(s.domain) LIKE $${params.length} ESCAPE '\\' OR LOWER(COALESCE(s.title, '')) LIKE $${params.length} ESCAPE '\\')`
  }

  const pageParams = [...params, PAGE_SIZE, (page - 1) * PAGE_SIZE]

  const [totalRow, rows] = await Promise.all([
    db.one<{ c: number }>(`SELECT COUNT(*)::int AS c FROM scans s WHERE ${where}`, params),
    db.query<Pick<ScanRow, 'domain' | 'scanned_at' | 'nuxt_version' | 'confidence' | 'signals' | 'final_url' | 'title' | 'screenshot_key' | 'og_image_key' | 'nsfw_label' | 'alt_text' | 'capture_quality' | 'site_category'> & { seen_count: number | null, tranco_rank_value: number | null }>(`
      SELECT s.domain, s.scanned_at::float8 AS scanned_at, s.nuxt_version, s.confidence, s.signals,
             s.final_url, s.title,
             s.screenshot_key, s.og_image_key, s.nsfw_label,
             s.alt_text, s.capture_quality, s.site_category,
             d.seen_count,
             t.rank AS tranco_rank_value
      FROM scans s
      LEFT JOIN domains d     ON d.domain  = s.domain
      LEFT JOIN tranco_rank t ON t.domain = s.domain
      WHERE ${where}
      ORDER BY ${orderClause}
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `, pageParams),
  ])

  const total = totalRow?.c ?? 0

  return {
    total,
    page,
    pageSize: PAGE_SIZE,
    pageCount: Math.min(Math.ceil(total / PAGE_SIZE), HITS_MAX_PAGE),
    sort: sortKey,
    order: order.toLowerCase(),
    hits: rows.map(r => ({
      domain: r.domain,
      scannedAt: r.scanned_at,
      version: r.nuxt_version,
      confidence: r.confidence,
      signals: parseSignals(r.signals),
      finalUrl: r.final_url,
      title: r.title,
      image: imageSourcesFor({
        screenshotKey: r.screenshot_key,
        ogImageKey: r.og_image_key,
        nsfwLabel: r.nsfw_label,
        altText: r.alt_text,
        captureQuality: r.capture_quality,
      }),
      siteCategory: r.site_category,
      seenCount: r.seen_count,
      rank: r.tranco_rank_value,
    })),
  }
}

const queryHitsCached = defineCachedFunction(queryHits, {
  swr: true,
  maxAge: 1,
  getKey: ({ page, version, category, sortKey, order }) =>
    `hits:${page}:${version ?? 'all'}:${category ?? 'all'}:${sortKey}:${order.toLowerCase()}`,
})

/** A version that npm has published, so the cache holds at most one entry set per release. */
async function isPublishedVersion(version: string): Promise<boolean> {
  return (await db.one<{ found: number }>('SELECT 1 AS found FROM nuxt_versions WHERE version = $1', [version])) !== undefined
}

export default defineEventHandler(async (event): Promise<HitsResponse> => {
  const eventQuery = getQuery(event)
  const category = isSiteCategory(eventQuery.category) ? eventQuery.category : null
  const page = parseHitsPage(eventQuery.page)
  const version = parseHitsVersion(eventQuery.version)
  const sortKey = typeof eventQuery.sort === 'string' && SORTS.has(eventQuery.sort) ? eventQuery.sort : 'scanned_at'
  const orderRaw = typeof eventQuery.order === 'string' ? eventQuery.order.toLowerCase() : 'desc'
  const order = orderRaw === 'asc' ? 'ASC' : 'DESC'
  const q = sanitizeSearchTerm(eventQuery.q)

  const params: HitsParams = { page, version, category, sortKey, order, q }
  // Only a canonical query with a version that npm published is cached, by Nitro and by the
  // CDN, so a request cannot mint unbounded cache entries.
  const cacheable = isCanonicalHitsQuery(eventQuery, { page: String(page), version, category, sort: sortKey, order: orderRaw })
    && (version === null || version === 'unknown' || await isPublishedVersion(version))
  event.res.headers.set('cache-control', cacheable ? CDN_CACHE : 'no-store')
  return cacheable ? queryHitsCached(params) : queryHits(params)
})
