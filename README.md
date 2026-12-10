# tidepool

**A firehose listener, four queues, Chromium screenshots, and a dashboard in one Nuxt app.**

Tidepool ports Daniel Roe's [nuxt.fyi](https://github.com/danielroe/nuxt.fyi) to [ViteHub](https://vitehub.dev) under the MIT License. The same code runs live on [Cloudflare Workers](https://tidepool.maximogarciamtnez.workers.dev), [Vercel](https://tidepool-rouge.vercel.app), and [Docker](https://tidepool.onmax.me). Demo hits go to a `sink` Channel and post nowhere.

## Features

From nuxt.fyi:

- Reads the Bluesky [Jetstream](https://github.com/bluesky-social/jetstream) firehose and pulls links from posts.
- Detects Nuxt from HTML markers (`<div id="__nuxt">`, `__NUXT_DATA__`, `window.__NUXT__`, `meta[name="generator"]`, `/_nuxt/` assets), static endpoint probes, and entry-chunk JavaScript.
- Captures 1280x800 JPEG screenshots in Chromium and hides cookie banners with a consent cookie, `localStorage` flags, injected CSS, and overlay filtering.
- Sends each screenshot and its page text to a vision model before storing the image. The model returns `safe`, `suggestive`, or `nsfw`, plus capture state, category, and alt text.
- Records hits and replies to Bluesky `@`-mentions that carry a link. Missing or stale domains enter the scan queue first. The original posts hits to Bluesky and Discord; this demo writes a row to `notifications` and replies only to DIDs in `BLUESKY_REPLY_ALLOW_DIDS`.
- Shows hits, Nuxt versions, recent sightings, and a submit form in a Nuxt dashboard on Postgres. Daily schedules refresh Tranco ranks and published npm Nuxt versions.

Added with ViteHub:

- Runs the same codebase on Cloudflare Workers, Vercel, and Docker. Small host switches stay in `nuxt.config.ts`.
- Turns `server/operations/scans/` into `vitehub` CLI commands (`stats`, `submit`, `status`, `probe`, `rescan`), local or remote with `--url <app>`. The ViteHub Console MCP server (`run_operation`) and Agents with `operations()` call the same files.
- Keeps the Jetstream cursor in the Bluesky Channel (`useChannel('bluesky').firehose()`). The Channel saves a batch cursor only after `onEvents` resolves, so a batch that throws runs again on the next pass. Run `vitehub daemon get firehose` to inspect the Daemon's status, holder, heartbeat, restarts, and last error.
- Scans the first link from a Discord `@`-mention in one test server (`DISCORD_TEST_GUILD_ID`) through `server/channels/discord.ts`.
- Seals the Bluesky app password and session tokens with `VITEHUB_CONNECTIONS_KEY` in `server/connections/bluesky.ts`. The Connection locks to `BLUESKY_HANDLE` and allows only two server writes: `atproto.repo.createRecord` and `atproto.repo.uploadBlob`.
- Limits every external fetch (`publicFetch`) and the screenshot Browser (`network: { access: 'public', enforce: 'requests' }`) to the public internet. On Docker, Chromium runs in the ViteHub Browser sidecar container, which checks every connection too. Tidepool stores private addresses as `blocked` and does not retry them.
- Runs tests with `vite-hub/test` (`setupViteHubTest()`) against an in-memory Postgres database and a fake Browser (`hub.setBrowser('capture', ...)`).

## One file per backend piece

The original `nuxt.fyi` splits work across a firehose daemon, a Nitro queue app, a Playwright container, cron auth routes, and ImageKit. In tidepool, each job is one typed file. ViteHub maps each file to the host backend: Durable Objects, Vercel Daemon containers, or a server process for Daemons, and Browser Run, `BROWSER_CDP_URL`, the ViteHub Browser sidecar, or local Chromium for screenshots.

| Job | Original `nuxt.fyi` | `tidepool` on ViteHub |
| --- | --- | --- |
| Firehose | Production-only Vercel Daemon | `server/daemons/firehose.ts` via the Bluesky Channel |
| Queues | Nitro app using `vercel.functionRules` | Four `defineQueue` files in `server/queues/` (`detect`, `capture`, `notify`, `reply`) |
| Screenshots | Playwright container and `SCANNER_TOKEN` | `server/browsers/capture.ts` with `defineBrowser` |
| Images | External ImageKit CDN | ViteHub Blob storage |
| Schedules | Cron routes using `CRON_SECRET` | Four `defineSchedule` files in `server/schedules/` (`tranco`, `nuxt-versions`, `outbox`, `mentions`) |
| Credentials | Webhook URL and password in env vars | `server/channels/` and a sealed Connection |
| Admin CLI | Scripts reading `DATABASE_URL` directly | `server/operations/scans/` for CLI, MCP, Agents |
| Local dev | Three dev processes | One process with `pnpm dev` |

```ts
// server/daemons/firehose.ts
export default defineDaemon({
  shutdownTimeout: '25s',
  memory: '1GB',
  async run({ signal }) {
    if (!config.firehoseEnabled) {
      log.info('[firehose] FIREHOSE_ENABLED=0; not reading Jetstream')
      await untilAborted(signal)
      return
    }

    const bluesky = useChannel('bluesky')
    const [error] = await bluesky.firehose({
      collections: ['app.bsky.feed.post'],
      batchSize: 1000,
      batchWait: `${config.firehoseFlushMs}ms`,
      signal,
      async onEvents(events) {
        // ...
        await recordFirehoseBatch(publish, counts, Date.now())
        for (const [mentionError] of await Promise.all(mentions.map(event => bluesky.receive(event)))) {
          if (mentionError) log.warn(`[firehose] bluesky receive failed: ${mentionError.message}`)
        }
      },
    })
    if (error) throw error
  },
})
```

```ts
// server/browsers/capture.ts
export default defineBrowser({
  network: { access: 'public', enforce: 'requests' },
  viewport: { width: 1280, height: 800 },
  userAgent: 'Mozilla/5.0 (compatible; Tidepool/0.1)',
  run: async (input: { url: string }, { browser }) => {
    const [openError, session] = await browser.open()
    if (openError) throw openError
    const { page } = session
    // ...
    await page.goto(input.url, { timeout: '30s', waitUntil: 'networkidle' })
    // ...
    return { image: await page.screenshot({ type: 'jpeg', quality: 80 }), pageText }
  },
})
```

Define an operation once to call it from the CLI, the Console MCP server, or an Agent. Add `--url <app>` with a Console key for a deployed host.

```ts
// server/operations/scans/submit.ts
export default defineOperation({
  description: 'Submit a site for a scan. A domain that was scanned recently is not queued again.',
  kind: 'write',
  input: v.object({ domain: v.string() }),
  cli: { positional: ['domain'] },
  run: ({ domain }) => queueSubmit(toDomain(domain), { publish, getScan, recordDomainSeen }),
})
```

```bash
pnpm exec vitehub scans stats
pnpm exec vitehub scans submit vitehub.dev
pnpm exec vitehub scans status vitehub.dev
pnpm exec vitehub scans probe vitehub.dev
pnpm exec vitehub scans rescan vitehub.dev
pnpm exec vitehub daemon get firehose
```

## Run it locally

```bash
cp .env.example .env
docker run -d --name tidepool-pg -e POSTGRES_USER=tidepool -e POSTGRES_PASSWORD=tidepool -e POSTGRES_DB=tidepool -p 127.0.0.1:54329:5432 postgres:17
pnpm install
pnpm db:migrate
pnpm dev
```

Set `AI_GATEWAY_API_KEY` in `.env` to see hits in the dashboard, because a site appears only after the vision model grades its screenshot. Run `pnpm test` for the test suite.

## Deploy

Every host deploys from `main` against Postgres. Read [docs/deploy.md](docs/deploy.md) for host setup, operations, channels, tests, and Doctor checks, and [docs/safety.md](docs/safety.md) for scan caps and safety rules.

| Host | Command |
| --- | --- |
| Cloudflare Workers | `HYPERDRIVE_ID=... MIGRATE_DATABASE_URL=... PUBLIC_URL=... scripts/deploy-cloudflare.sh` |
| Vercel | `vercel deploy --prod` |
| Docker | `scripts/deploy-docker.sh <ssh target> <remote dir> <health url>` |

Try ViteHub at [vitehub.dev](https://vitehub.dev). Published under the [MIT License](LICENSE), ported from [nuxt.fyi](https://github.com/danielroe/nuxt.fyi) by Daniel Roe (MIT).
