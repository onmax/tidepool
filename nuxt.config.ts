import { env } from 'vite-hub/env'
import wrangler from './wrangler.json' with { type: 'json' }

// The host of this build. Vercel sets VERCEL, the Daemon image build and the Cloudflare deploy
// script set VITEHUB_HOST, and Node is the default. Only the few lines below differ per host.
const hostName = (process.env.VITEHUB_HOST ?? process.env.NITRO_PRESET ?? (process.env.VERCEL ? 'vercel' : 'node')).toLowerCase()
const host = hostName.startsWith('cloudflare') ? 'cloudflare' : hostName.startsWith('vercel') ? 'vercel' : 'node'

// Vercel Hobby runs a cron job at most once a day, so every Schedule runs daily there.
const vercelCron = { outbox: '0 1 * * *', mentions: '0 2 * * *', tranco: '0 3 * * *', 'nuxt-versions': '0 4 * * *' }

// The variables that `vitehub env diff` and `env push` manage on Cloudflare. Secrets go
// through `vitehub env push`; plain values go to the Worker `vars`.
const plain = (name: string) => env({ optional: true, source: env.source(name) })

// The read APIs tolerate a few seconds of staleness, so let the CDN absorb the repeat
// traffic.
const cdnCache = () => ({
  headers: { 'cache-control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=300' },
})

export default defineNuxtConfig({
  compatibilityDate: '2025-01-01',
  devtools: { enabled: false },
  modules: ['@nuxt/image', 'vite-hub/nuxt', 'vite-doctor/nuxt'],
  vitehub: {
    queue: true,
    channels: true,
    // The management API (set-key, inspect, activity) in production, for the owner only.
    connections: { management: { actor: './server/connections-auth.ts' } },
    // On Vercel, Rate Limit counts in KV. Keep KV in the Postgres Database, so no Upstash.
    kv: host === 'vercel' ? { driver: 'database' } : true,
    // Lets `vitehub daemon get --url` and the other operations reach a deployed app. Needs
    // VITEHUB_CONSOLE_KEY_<NAME> on the host.
    console: true,
    schedule: host === 'vercel' ? { cron: vercelCron } : true,
    // The tables come from the hand-written SQL in server/databases/default/migrations, so the app has no Definition file.
    database: {
      dialect: 'postgresql',
      driver: 'node-postgres',
      connection: { url: env({ secret: true, source: env.source('DATABASE_URL') }) },
      cloudflare: { hyperdriveId: env({ source: env.source('HYPERDRIVE_ID') }) },
    },
    rateLimit: true,
    blob: {
      serve: { access: 'public' },
      // The Vercel Blob store of this project is private. The serve route sends the objects.
      ...(host === 'vercel' && { driver: 'vercel' as const, access: 'private' as const }),
      // Workers have no sharp, so Photon (WebAssembly) makes the `?w=` variants there.
      ...(host === 'cloudflare' && { images: { transformer: 'photon' as const } }),
    },
    // Local Chromium on node, Browser Run on Cloudflare, BROWSER_CDP_URL on Vercel.
    browser: true,
    ...(host === 'cloudflare' && {
      cloudflare: { vars: true },
      env: {
        prefix: false,
        server: {
          accessToken: env({ secret: true, source: env.source('ACCESS_TOKEN') }),
          aiGatewayApiKey: env({ secret: true, optional: true, source: env.source('AI_GATEWAY_API_KEY') }),
          connectionsKey: env({ secret: true, optional: true, source: env.source('VITEHUB_CONNECTIONS_KEY') }),
          discordBotToken: env({ secret: true, optional: true, source: env.source('DISCORD_BOT_TOKEN') }),
          discordPublicKey: plain('DISCORD_PUBLIC_KEY'),
          discordApplicationId: plain('DISCORD_APPLICATION_ID'),
          discordTestGuildId: plain('DISCORD_TEST_GUILD_ID'),
          blueskyHandle: plain('BLUESKY_HANDLE'),
          blueskyReplyAllowDids: plain('BLUESKY_REPLY_ALLOW_DIDS'),
          visionModel: plain('VISION_MODEL'),
          maxDetectsPerHour: plain('MAX_DETECTS_PER_HOUR'),
          maxFirehoseDetectsPerHour: plain('MAX_FIREHOSE_DETECTS_PER_HOUR'),
          maxVisionPerDay: plain('MAX_VISION_PER_DAY'),
          maxSubmitVisionPerDay: plain('MAX_SUBMIT_VISION_PER_DAY'),
          rescanAfterMs: plain('RESCAN_AFTER_MS'),
          replyFreshnessMs: plain('REPLY_FRESHNESS_MS'),
          firehoseEnabled: plain('FIREHOSE_ENABLED'),
          firehoseFlushMs: plain('FIREHOSE_FLUSH_MS'),
          jetstreamUrl: plain('JETSTREAM_URL'),
          verbose: plain('VERBOSE'),
          publicUrl: plain('PUBLIC_URL'),
          blobPublicUrl: plain('BLOB_PUBLIC_URL'),
        },
      },
    }),
  },
  // Wrangler applies only the Durable Object migrations after the last tag that the Worker applied,
  // so the order of the tags must not change between deploys. ViteHub orders the tags of its
  // packages one package at a time, and a class that a newer build adds can land before older
  // tags. wrangler.json holds the order of the deployed Worker: add a new tag at the end.
  ...(host === 'cloudflare' && { nitro: { cloudflare: { wrangler: { migrations: wrangler.migrations } } } }),
  experimental: {
    typedPages: true,
    defaults: {
      nuxtLink: {
        prefetchOn: { interaction: true },
      },
    },
  },
  routeRules: {
    // Nothing here is meant to be indexed.
    '/**': { headers: { 'x-robots-tag': 'noindex' } },
    '/api/stats': cdnCache(),
    '/api/hits': cdnCache(),
    '/api/hits/**': cdnCache(),
    '/api/recent': cdnCache(),
  },
  app: {
    head: {
      title: 'tidepool',
      htmlAttrs: { lang: 'en' },
      meta: [
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: 'Nuxt sites detected on the Bluesky firehose' },
        { name: 'robots', content: 'noindex' },
        { name: 'theme-color', content: '#0a0a0a' },
        { property: 'og:title', content: 'tidepool' },
        { property: 'og:description', content: 'Nuxt sites detected on the Bluesky firehose' },
        { property: 'og:type', content: 'website' },
        { name: 'twitter:card', content: 'summary' },
      ],
      link: [
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
      ],
    },
  },
})
