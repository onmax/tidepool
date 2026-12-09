import { config } from '../config.ts'
import { log } from '../log.ts'
import { shouldSkipDomain } from '../domains.ts'
import { mergeDetection } from '../detection-state.ts'
import { detectDomain } from '../scan/index.ts'
import {
  getScan,
  lastVersionCheck,
  recordDetection,
  recordVersionCheck,
  withTransaction,
} from '../store.ts'
import { handoff, publishHandoff, publishPendingHandoffs, stageHandoff, type Handoff } from './outbox.ts'
import { claimDetect } from './firehose.ts'
import { flushPendingReplies } from './replies.ts'
import type { Messages, PipelineDeps } from './types.ts'


interface DetectedState {
  scannedAt: number
  isNuxt: boolean
  finalUrl: string | null
  ogImage: string | null
  redirectedTo: string | null
}

/**
 * A reply-triggered detection stays reply-triggered across a redirect, so the destination
 * is held to the reply freshness window. A submitted one stays submitted, so its capture
 * counts against the submit share of the vision budget.
 */
function nextHandoff(message: Messages['detect'], state: DetectedState, now: number): Handoff | null {
  const via = message.via ?? []
  const notify = message.notify === false ? { notify: false as const } : {}
  const once = message.reason === 'rescan' ? now : undefined
  if (state.redirectedTo && state.redirectedTo !== message.domain) {
    if (shouldSkipDomain(state.redirectedTo) || via.includes(state.redirectedTo)) return null
    return handoff('detect', {
      domain: state.redirectedTo,
      reason: message.reason === 'reply' || message.reason === 'submit' ? message.reason : 'redirect',
      via: [...via, message.domain],
      ...notify,
    }, once)
  }
  if (state.isNuxt && state.finalUrl) {
    return handoff('capture', {
      domain: message.domain,
      scannedAt: state.scannedAt,
      finalUrl: state.finalUrl,
      candidateOgImage: state.ogImage,
      ...(via.length > 0 ? { via } : {}),
      ...notify,
      ...(message.reason === 'submit' ? { submitted: true as const } : {}),
    }, once)
  }
  return null
}

/**
 * Writes `next` to the outbox when it may run. A redirect is a new detection, so it counts
 * against the hourly detect budget like a sighting does. Only a reply or a rescan, which a
 * person asked for, skips the budget. Call it inside a transaction.
 */
async function stageAdmitted(message: Messages['detect'], next: Handoff | null, now: number): Promise<Handoff | null> {
  if (!next) return null
  const exempt = next.topic !== 'detect' || message.reason === 'reply' || message.reason === 'rescan'
  if (!exempt && !await claimDetect(message.reason, now)) {
    log.warn(`[detect] detect budget spent; not following ${message.domain} to ${next.message.domain}`)
    return null
  }
  await stageHandoff(next, now)
  return next
}

/**
 * Detection handler: runs the cheap HTML/probe/JS pipeline, persists the merged result,
 * and hands off either to a capture for a confirmed Nuxt hit or to the pending-reply
 * flusher when there is nothing to capture. A redirect to another registrable domain
 * publishes detection for the destination instead, carrying this domain in `via` so
 * replies pending on it are sent with the destination's scan.
 *
 * The handoff is written to the outbox in the same transaction as the detection, so a
 * failed publish is retried by a redelivery that finds the scan fresh, or by the sweep.
 */
export async function handleDetect(message: Messages['detect'], deps: PipelineDeps): Promise<void> {
  const { domain, reason } = message
  const via = message.via ?? []
  const clock = deps.now ?? Date.now
  const now = clock()

  const existing = await getScan(domain)
  if (existing && reason !== 'rescan') {
    const freshness = reason === 'reply' ? config.replyFreshnessMs : config.rescanAfterMs
    if (existing.outcome !== 'error' && now - existing.scanned_at < freshness) {
      log.debug(`[detect] ${domain} recently scanned, skipping`)
      const next = nextHandoff(message, {
        scannedAt: existing.scanned_at,
        isNuxt: existing.is_nuxt,
        finalUrl: existing.final_url,
        ogImage: existing.og_image,
        redirectedTo: existing.redirected_to,
      }, now)
      // Replies can be waiting on a reply-triggered detection or anywhere on a redirect
      // chain, so those follow a cached redirect and flush from a reply-fresh scan. A
      // republished handoff flushes once its own result lands.
      const repliesWait = reason === 'reply' || via.length > 0
      if (repliesWait && next?.topic === 'detect') {
        const admitted = await withTransaction(() => stageAdmitted(message, next, now))
        if (admitted) {
          await publishHandoff(deps.publish, admitted, clock())
          return
        }
      }
      if (next && await publishPendingHandoffs(deps.publish, [next.idempotencyKey], clock()) > 0) return
      if (repliesWait && now - existing.scanned_at < config.replyFreshnessMs) await flushPendingReplies(domain, via)
      return
    }
  }

  const outcome = await detectDomain(domain)

  const { merged, next, recorded } = await withTransaction(async () => {
    // The raw observation is history; what we store is smoothed. A previous negative
    // corroborates this one, which is what lets a genuine migration off Nuxt land without
    // a single flaky scan being able to.
    const previousCheck = await lastVersionCheck(domain)
    await recordVersionCheck({
      domain,
      isNuxt: outcome.detection.isNuxt,
      nuxtVersion: outcome.detection.nuxtVersion,
      outcome: outcome.outcome,
      blockSignal: outcome.blockSignal,
      checkedAt: now,
    })
    const merged = mergeDetection(existing, outcome, {
      allowDowngrade: previousCheck?.outcome === 'ok' && previousCheck.is_nuxt === false,
    })
    const recorded = await recordDetection({
      domain: outcome.domain,
      scannedAt: now,
      isNuxt: merged.isNuxt,
      nuxtVersion: merged.nuxtVersion,
      confidence: merged.confidence,
      signals: merged.signals,
      finalUrl: outcome.finalUrl,
      title: outcome.title,
      ogImage: outcome.ogImage,
      redirectedTo: outcome.redirectedTo,
      error: outcome.error,
      outcome: outcome.outcome,
      blockSignal: outcome.blockSignal,
      httpStatus: outcome.httpStatus,
      hostingPlatform: outcome.hostingPlatform,
      hostingCdn: outcome.hostingCdn,
    })
    if (!recorded) return { merged, next: null, recorded }
    const next = await stageAdmitted(message, nextHandoff(message, {
      scannedAt: now,
      isNuxt: merged.isNuxt,
      finalUrl: outcome.finalUrl,
      ogImage: outcome.ogImage,
      redirectedTo: outcome.redirectedTo,
    }, now), now)
    return { merged, next, recorded }
  })
  if (!recorded) {
    log.info(`[detect] ${domain} has a newer scan; this one is not stored`)
    return
  }
  if (merged.heldDowngrade) {
    log.warn(`[detect] ${domain} read as non-Nuxt but was ${existing?.nuxt_version ?? 'a confirmed hit'}; awaiting a second opinion`)
  }

  if (next) {
    if (next.topic === 'detect') log.info(`[detect] ${domain} redirects to ${next.message.domain}; publishing destination`)
    else log.success(`[detect] ${domain} is Nuxt (confidence=${merged.confidence}, version=${merged.nuxtVersion ?? 'unknown'})`)
    await publishHandoff(deps.publish, next, clock())
    return
  }

  if (outcome.redirectedTo && outcome.redirectedTo !== domain) log.info(`[detect] ${domain} redirects to ${outcome.redirectedTo}; not following`)
  else if (outcome.error) log.debug(`[detect] ${domain} error: ${outcome.error}`)
  else log.debug(`[detect] ${domain} not Nuxt`)
  await flushPendingReplies(domain, via)
}
