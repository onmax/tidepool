import { defineEnv, env } from 'vite-hub/env'

const DAY_MS = 24 * 60 * 60 * 1000

// The variables of the app, read by the build, `vitehub env push`, `vitehub env example`, the
// Cloudflare `vars` and server code. An empty value counts as missing, so the default applies.
export default defineEnv({
  prefix: false,
  server: {
    aiGatewayApiKey: env({ secret: true, optional: true, source: env.source('AI_GATEWAY_API_KEY') }),
    connectionsKey: env({ secret: true, optional: true, source: env.source('VITEHUB_CONNECTIONS_KEY') }),
    discordBotToken: env({ secret: true, optional: true, source: env.source('DISCORD_BOT_TOKEN') }),
    discordPublicKey: env({ optional: true, source: env.source('DISCORD_PUBLIC_KEY') }),
    discordApplicationId: env({ optional: true, source: env.source('DISCORD_APPLICATION_ID') }),
    /** The only server the bot answers in. A mention from any other server is ignored. */
    discordGuildId: env({ optional: true, source: env.source('DISCORD_TEST_GUILD_ID') }),
    /** The only account the Bluesky Connection signs in as. Without it, Bluesky is off. */
    blueskyHandle: env({ optional: true, source: env.source('BLUESKY_HANDLE') }),
    /** Replies go only to these DIDs. Any other mention is recorded and never answered. */
    blueskyReplyAllowDids: env.list({ default: [], source: env.source('BLUESKY_REPLY_ALLOW_DIDS') }),
    visionModel: env({ default: 'google/gemini-3.5-flash-lite', source: env.source('VISION_MODEL') }),
    /** Most detections in one hour, from the firehose and the submit form together. */
    maxDetectsPerHour: env.number({ default: 60, source: env.source('MAX_DETECTS_PER_HOUR') }),
    /** Most of those detections that the firehose and its redirects may use. The rest stay for submissions. */
    maxFirehoseDetectsPerHour: env.number({ default: 40, source: env.source('MAX_FIREHOSE_DETECTS_PER_HOUR') }),
    maxVisionPerDay: env.number({ default: 50, source: env.source('MAX_VISION_PER_DAY') }),
    /** Most of those vision calls that submit-form scans may use in one day. */
    maxSubmitVisionPerDay: env.number({ default: 20, source: env.source('MAX_SUBMIT_VISION_PER_DAY') }),
    /** Age after which a seen domain is scanned again. */
    rescanAfterMs: env.number({ default: 30 * DAY_MS, source: env.source('RESCAN_AFTER_MS') }),
    /** Age after which a mention gets a fresh scan instead of the stored one. */
    replyFreshnessMs: env.number({ default: DAY_MS, source: env.source('REPLY_FRESHNESS_MS') }),
    /** The firehose reads Jetstream unless this is false. */
    firehoseEnabled: env.boolean({ default: true, source: env.source('FIREHOSE_ENABLED') }),
    /** How long a firehose batch waits for more posts before it is stored. */
    firehoseFlushMs: env.number({ default: 2000, source: env.source('FIREHOSE_FLUSH_MS') }),
    verbose: env.boolean({ default: false, source: env.source('VERBOSE') }),
    /** Public base URL of the dashboard, used in links that a reply carries. */
    publicUrl: env({ default: 'https://tidepool.example', source: env.source('PUBLIC_URL') }),
    blobPublicUrl: env({ optional: true, source: env.source('BLOB_PUBLIC_URL') }),
  },
})
