import { env } from 'vite-hub/env'

// The host comes from DEPLOY_HOST (node, cloudflare or vercel), then VITEHUB_HOST, which the
// Vercel Daemon image build sets. Node is the default.
// SAFETY: DEPLOY_HOST and VITEHUB_HOST hold one of these three hosts.
const host = (process.env.DEPLOY_HOST ?? process.env.VITEHUB_HOST ?? 'node') as 'node' | 'cloudflare' | 'vercel'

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
    host,
    queue: true,
    channels: true,
    // The management API (set-key, inspect, activity) in production, for the owner only.
    connections: { management: { actor: './server/connections-auth.ts' } },
    kv: true,
    // Lets `vitehub daemon get --url` and the other operations reach a deployed app. Needs
    // VITEHUB_CONSOLE_KEY_<NAME> on the host.
    console: true,
    schedule: true,
    // The tables come from the hand-written SQL in server/databases/default/migrations, so the app has no Definition file.
    database: {
      dialect: 'postgresql',
      driver: 'node-postgres',
      connection: { url: env({ secret: true, source: env.source('DATABASE_URL') }) },
      cloudflare: { hyperdriveId: env({ source: env.source('HYPERDRIVE_ID') }) },
    },
    rateLimit: true,
    blob: { serve: { access: 'public' } },
    // Local Chromium on node, Browser Run on Cloudflare, BROWSER_CDP_URL on Vercel.
    browser: true,
  },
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
