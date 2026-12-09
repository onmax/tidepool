import * as v from 'valibot'
import { config } from './config.ts'
import { canonicalDomain, normaliseUrl, shouldSkipDomain } from './domains.ts'
import { publishBudgetedDetect } from './pipeline/firehose.ts'
import type { Publisher } from './pipeline/index.ts'
import type { ScanRow } from './store.ts'

export interface SubmitDeps {
  /** Publishes the detection when the domain needs a scan. */
  publish: Publisher
  /** Looks up an existing scan so recently-scanned domains skip the queue. */
  getScan: (domain: string) => Promise<ScanRow | undefined>
  /** Tracks the submission in the `domains` table so it shows up on /recent. */
  recordDomainSeen: (domain: string) => Promise<void>
  /** Defaults to Date.now. */
  now?: () => number
}

export type SubmitResult = {
  domain: string
  /** `busy` means the detect budget of the hour is spent, and nothing was queued. */
  status: 'queued' | 'recently-scanned' | 'busy'
  /** When the domain was last scanned, for `recently-scanned`. */
  scannedAt: number | null
}

/** A URL or a bare hostname. The output `url` is the canonical domain to scan. */
export const SubmitSchema = v.object({
  url: v.pipe(
    v.string(),
    v.trim(),
    v.nonEmpty('enter a domain or url first'),
    v.maxLength(512, 'url too long'),
    v.rawTransform(({ dataset, addIssue, NEVER }) => {
      const normalised = normaliseUrl(dataset.value)
      if (!normalised) {
        addIssue({ message: 'invalid url' })
        return NEVER
      }
      const domain = canonicalDomain(normalised.hostname)
      if (shouldSkipDomain(domain) || shouldSkipDomain(normalised.registrable)) {
        addIssue({ message: 'domain is on the global skip list' })
        return NEVER
      }
      return domain
    }),
  ),
})

/**
 * Accepts a bare domain or a URL and returns its canonical domain, with the same checks as
 * a submission. Throws for an IP address, localhost, or a domain on the skip list.
 */
export function toDomain(input: string): string {
  return v.parse(SubmitSchema, { url: input }).url
}

/**
 * Records the sighting of a submitted domain and publishes detection unless the stored
 * scan is recent and did not error. The detection counts against `MAX_DETECTS_PER_HOUR`, and
 * may use the slots that `MAX_FIREHOSE_DETECTS_PER_HOUR` keeps from the firehose.
 */
export async function queueSubmit(domain: string, deps: SubmitDeps): Promise<SubmitResult> {
  await deps.recordDomainSeen(domain)

  const existing = await deps.getScan(domain)
  const now = deps.now?.() ?? Date.now()
  // An errored scan says nothing about the site, so it does not hold a new submission back.
  // Its key names that scan, so the queue does not drop the retry as a repeat of the first.
  const errored = existing?.outcome === 'error'
  if (existing && !errored && now - existing.scanned_at < config.rescanAfterMs) {
    return { domain, status: 'recently-scanned', scannedAt: existing.scanned_at }
  }

  const queued = await publishBudgetedDetect(deps.publish, { domain, reason: 'submit' }, now, errored ? existing.scanned_at : undefined)
  return { domain, status: queued ? 'queued' : 'busy', scannedAt: null }
}
