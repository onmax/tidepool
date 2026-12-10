import type { QueueSendStatus, QueueTransaction } from 'vite-hub/queue'

export type Topic = 'detect' | 'capture' | 'notify' | 'reply'

export interface Messages {
  /**
   * `via` lists the domains that redirected here, in order, when the message follows a redirect.
   * `notify: false` means the capture that follows publishes no notification.
   * `submitted: true` means the capture came from the public submit form, and counts against
   * `MAX_SUBMIT_VISION_PER_DAY`.
   * `scannedAt` names the scan that the capture belongs to: a capture for an older scan stores nothing.
   * `recapture: true` captures again a scan that already has its capture.
   */
  detect: { domain: string, reason: 'firehose' | 'submit' | 'reply' | 'redirect' | 'rescan', via?: string[], notify?: false }
  capture: { domain: string, scannedAt: number, finalUrl: string, candidateOgImage: string | null, via?: string[], notify?: false, submitted?: true, recapture?: true }
  notify: { domain: string }
  reply:
    | { channel: 'discord', messageId: string, thread: string, authorId: string, domain: string }
    | { channel: 'bluesky', postUri: string, postCid: string, rootUri: string, rootCid: string, authorDid: string, domain: string }
}

/** The reply message of a Bluesky mention. */
export type BlueskyReplyMessage = Extract<Messages['reply'], { postUri: string }>

/** A message for the queue of its topic, with its deduplication key. */
export type Job = { [T in Topic]: { topic: T, message: Messages[T], idempotencyKey: string } }[Topic]

export interface PublishOptions {
  /** Sends the job only when this transaction commits. */
  transaction?: QueueTransaction
}

export interface Publisher {
  /** Sends `job`, and returns `duplicate` when the queue already holds its key. */
  send(job: Job, options?: PublishOptions): Promise<QueueSendStatus>
}

export interface PipelineDeps {
  publish: Publisher
  /** Defaults to Date.now. */
  now?: () => number
  /** The Queue delivers this message no more, so a failure that a retry could fix is stored as final. */
  lastAttempt?: boolean
}
