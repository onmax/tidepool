// The only module that reads `process.env`. Each value is read when it is used, so a test
// can set a variable before the call, and a Worker reads the value of the current deploy.

function text(name: string): string {
  // doctor-disable-next-line nitro/runtime/no-process-env-in-server -- plain Node tests import this module without the Nitro app that useRuntimeConfig() needs
  return process.env[name]?.trim() ?? ''
}

function num(name: string, fallback: number): number {
  const n = Number(text(name) || Number.NaN)
  return Number.isFinite(n) ? n : fallback
}

export const config = {
  /** Guards the Connections management API. */
  get accessToken() { return text('ACCESS_TOKEN') },
  get jetstreamUrl() { return text('JETSTREAM_URL') || 'wss://jetstream2.us-east.bsky.network/subscribe' },
  /** How often the firehose batcher writes its accumulated domains and cursor. */
  get firehoseFlushMs() { return num('FIREHOSE_FLUSH_MS', 2000) },
  /** The firehose reads Jetstream unless this is `0`. */
  get firehoseEnabled() { return text('FIREHOSE_ENABLED') !== '0' },
  get rescanAfterMs() { return num('RESCAN_AFTER_MS', 30 * 24 * 60 * 60 * 1000) },
  /** How old a stored scan may be before an @-mention gets a fresh scan instead of the
   *  cached result. Tighter than `rescanAfterMs` because the requester asked directly. */
  get replyFreshnessMs() { return num('REPLY_FRESHNESS_MS', 24 * 60 * 60 * 1000) },
  get verbose() { return text('VERBOSE') === '1' },
  /** Most detections in one hour, from the firehose and the submit form together. */
  get maxDetectsPerHour() { return num('MAX_DETECTS_PER_HOUR', 60) },
  /** Most of those detections that the firehose and its redirects may use. The rest stay for submissions. */
  get maxFirehoseDetectsPerHour() { return num('MAX_FIREHOSE_DETECTS_PER_HOUR', 40) },
  /** Most vision calls in one day. */
  get maxVisionPerDay() { return num('MAX_VISION_PER_DAY', 50) },
  /** Most of those vision calls that submit-form scans may use in one day. */
  get maxSubmitVisionPerDay() { return num('MAX_SUBMIT_VISION_PER_DAY', 20) },
  /** The vision model reads screenshots only when the AI Gateway key is set. */
  get visionEnabled() { return text('AI_GATEWAY_API_KEY') !== '' },
  get visionModel() { return text('VISION_MODEL') || 'google/gemini-3.5-flash-lite' },
  /** Public base URL of the dashboard, used in links that a reply carries. */
  get publicUrl() { return (text('PUBLIC_URL') || 'https://tidepool.example').replace(/\/$/, '') },
  discord: {
    /** The only server the bot answers in. A mention from any other server is ignored. */
    get guildId() { return text('DISCORD_TEST_GUILD_ID') },
  },
  bluesky: {
    /** The only account the Bluesky Connection signs in as. `set-key` refuses any other. */
    get handle() { return text('BLUESKY_HANDLE') },
    /** Replies go only to these DIDs. Any other mention is recorded and never answered. */
    get replyAllowDids() { return text('BLUESKY_REPLY_ALLOW_DIDS').split(',').map(did => did.trim()).filter(Boolean) },
  },
}
