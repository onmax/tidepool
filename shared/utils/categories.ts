export { isSiteCategory, SITE_CATEGORIES, type SiteCategory } from '../../server/lib/categories.ts'

/** Display form of a category slug, e.g. `real estate` for `real-estate`. */
export function categoryLabel(category: string): string {
  return category.replace(/-/g, ' ')
}
