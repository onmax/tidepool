import { config } from '../config.ts'
import type { ScanRow } from '../store.ts'

export function truncate(s: string, max: number): string {
  if (s.length <= max) return s
  return `${s.slice(0, max - 1).trimEnd()}\u2026`
}

/**
 * URL of the dashboard's per-domain detail page. Used as the embed-card link in replies
 * so the requester gets a clear "this is what we think, with signals" page whether the
 * site turned out to be Nuxt or not.
 */
function hitsUrl(domain: string): string {
  return `${config.publicUrl}/hits/${encodeURIComponent(domain)}`
}

/**
 * Builds the body of a reply post: the text the user sees in their notifications, and
 * the embed-card payload (if any). Three shapes:
 *
 *  - confirmed Nuxt: short text ("`<domain>` is built with Nuxt v4.x"), card with screenshot.
 *  - confirmed not Nuxt: text only ("As far as I can tell, `<domain>` isn't built with Nuxt"),
 *    link to `/hits/<domain>` in a card with no thumb.
 *  - scan error: text only ("Couldn't reach `<domain>` to check"), link to `/hits/<domain>`.
 *
 * With `redirectedFrom`, the text names the requested domain and where it redirects
 * ("`<from>` redirects to `<domain>`, which is built with Nuxt v4.x"). A scan that is
 * itself a redirect names its target.
 */
export function buildReplyBody(scan: ScanRow | null, domain: string, redirectedFrom?: string): { text: string, link: string, title: string, description: string } {
  const lead = redirectedFrom ? `${redirectedFrom} redirects to ${domain}, which` : null
  if (scan?.redirected_to) {
    return {
      text: lead ? `${lead} redirects to ${scan.redirected_to}.` : `${domain} redirects to ${scan.redirected_to}.`,
      link: hitsUrl(domain),
      title: `${domain} on tidepool`,
      description: `Redirects to ${scan.redirected_to}.`,
    }
  }
  if (!scan) {
    return {
      text: lead ? `${lead} I couldn't reach to check.` : `Couldn't reach ${domain} to check.`,
      link: hitsUrl(domain),
      title: `${domain} on tidepool`,
      description: 'Scan failed; no detection result recorded.',
    }
  }
  if (scan.is_nuxt) {
    const version = scan.nuxt_version ? `v${scan.nuxt_version}` : ''
    const subject = lead ? `${lead} is` : `${domain} is`
    const text = version ? `${subject} built with Nuxt ${version}.` : `${subject} built with Nuxt.`
    return {
      text,
      link: hitsUrl(domain),
      title: scan.title || domain,
      description: version ? `Detected Nuxt ${version} on ${domain}.` : `Detected Nuxt on ${domain}.`,
    }
  }
  if (scan.error) {
    return {
      text: lead ? `${lead} I couldn't reach to check.` : `Couldn't reach ${domain} to check.`,
      link: hitsUrl(domain),
      title: `${domain} on tidepool`,
      description: scan.error,
    }
  }
  return {
    text: lead ? `${lead} as far as I can tell isn't built with Nuxt.` : `As far as I can tell, ${domain} isn't built with Nuxt.`,
    link: hitsUrl(domain),
    title: `${domain} on tidepool`,
    description: 'No Nuxt signals detected.',
  }
}
