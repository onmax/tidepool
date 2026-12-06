function num(value: string | undefined, fallback: number): number {
  if (!value) return fallback
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function bool(value: string | undefined): boolean {
  return value === '1' || value === 'true'
}

export const config = {
  /** Postgres connection string. Neon in production, a local Postgres (or a Neon branch) in
   *  development. */
  databaseUrl: process.env.DATABASE_URL || '',
  jetstreamUrl: process.env.JETSTREAM_URL || 'wss://jetstream2.us-east.bsky.network/subscribe',
  /** How often the firehose batcher writes its accumulated domains and cursor. */
  firehoseFlushMs: num(process.env.FIREHOSE_FLUSH_MS, 2000),
  rescanAfterMs: num(process.env.RESCAN_AFTER_MS, 30 * 24 * 60 * 60 * 1000),
  /** How old a stored scan may be before an @-mention gets a fresh scan instead of the
   *  cached result. Tighter than `rescanAfterMs` because the requester asked directly. */
  replyFreshnessMs: num(process.env.REPLY_FRESHNESS_MS, 24 * 60 * 60 * 1000),
  verbose: bool(process.env.VERBOSE),
  /** The firehose reads Jetstream only while this is not `0`. */
  firehoseEnabled: process.env.FIREHOSE_ENABLED !== '0',
  /** Most detections the firehose may publish in one hour. */
  maxDetectsPerHour: num(process.env.MAX_DETECTS_PER_HOUR, 60),
  /** Most vision calls in one day. */
  maxVisionPerDay: num(process.env.MAX_VISION_PER_DAY, 50),
  /** Public base URL of the dashboard, used in links that a reply carries. */
  publicUrl: (process.env.PUBLIC_URL || 'https://tidepool.example').replace(/\/$/, ''),
  /** Public base URL of the served Blob store, e.g. `https://example.com/_vitehub/blob`. Only
   *  the Bluesky and Discord replies use it, to link the stored images. */
  blobPublicUrl: process.env.BLOB_PUBLIC_URL || '',
  discord: {
    /** The only server the bot answers in. A mention from any other server is ignored. */
    guildId: process.env.DISCORD_TEST_GUILD_ID || '',
  },
  bluesky: {
    /** The only account the Bluesky Connection signs in as. `set-key` refuses any other. */
    handle: process.env.BLUESKY_HANDLE || '',
    /** Replies go only to these DIDs. Any other mention is recorded and never answered. */
    replyAllowDids: (process.env.BLUESKY_REPLY_ALLOW_DIDS || '').split(',').map(did => did.trim()).filter(Boolean),
  },
} as const

export type Config = typeof config
