# tidepool

**A firehose listener, four queues, Chromium screenshots, and a dashboard in one Nuxt app.**

![Tidepool dashboard](.github/assets/dashboard.jpg)

Tidepool ports Daniel Roe's [nuxt.fyi](https://github.com/danielroe/nuxt.fyi) to [ViteHub](https://vitehub.dev) (see more [ViteHub projects](https://vitehub.dev/projects)) under the MIT License. The same code runs live on [Cloudflare Workers](https://tidepool.maximogarciamtnez.workers.dev), [Vercel](https://tidepool-rouge.vercel.app), and [Docker](https://tidepool.onmax.me). Demo hits go to a [`sink`](server/channels/sink.ts) Channel and post nowhere.

## Features

From nuxt.fyi:

- **Firehose ingestion.** Reads the Bluesky [Jetstream](https://github.com/bluesky-social/jetstream) firehose and pulls links from posts.
- **Nuxt detection.** Checks HTML markers, static endpoints, and entry-chunk JavaScript.
- **Screenshots and moderation.** Captures 1280x800 Chromium JPEGs with cookie banners hidden and grades them with a vision model before saving.
- **Mentions and dashboard.** Replies to allow-listed Bluesky `@`-mentions, refreshes Tranco ranks and npm versions daily, and serves hits with a [Form](https://vitehub.dev/docs/forms) ([source](server/forms/submit.ts)) on [Postgres](https://vitehub.dev/docs/database).

Added with ViteHub:

- **Three hosts, one codebase.** Runs on Cloudflare Workers, Vercel, and Docker with small switches in [`nuxt.config.ts`](nuxt.config.ts).
- **CLI, MCP, and Agents.** [`server/operations/scans/`](server/operations/scans/) exposes five operations to the `vitehub` CLI, local or with `--url <app>`, plus Console MCP and Agents.
- **Cursor-safe firehose and Discord.** The [Bluesky Channel](server/channels/bluesky.ts) commits the Jetstream cursor after each batch, and the [Discord Channel](server/channels/discord.ts) scans `@`-mentions in a test server.
- **Sealed auth and public egress.** [Bluesky credentials](server/connections/bluesky.ts) stay encrypted and locked to one handle, while `publicFetch`, the [Browser](server/browsers/capture.ts), and the [Docker sidecar](compose.yaml) block private IPs.
- **In-memory tests.** `pnpm test` runs against in-memory Postgres and a fake Browser via `vite-hub/test`.

## One file per backend piece

The original `nuxt.fyi` splits work across a firehose daemon, a Nitro queue app, a Playwright container, cron auth routes, and ImageKit. In tidepool, each job is one typed file and ViteHub maps it to the host backend. [Daemons](https://vitehub.dev/docs/daemon) run on Durable Objects, Vercel Daemons, or Node. [Browser](https://vitehub.dev/docs/browser) screenshots run on Browser Run, `BROWSER_CDP_URL`, the Browser sidecar, or local Chromium.

| Job | Original `nuxt.fyi` | `tidepool` on ViteHub |
| --- | --- | --- |
| Firehose | Production-only Vercel Daemon | [`server/daemons/firehose.ts`](server/daemons/firehose.ts) via the [Bluesky Channel](server/channels/bluesky.ts) |
| [Queues](https://vitehub.dev/docs/queue) | Nitro app using `vercel.functionRules` | [`server/queues/`](server/queues/): [`detect`](server/queues/detect.ts), [`capture`](server/queues/capture.ts), [`notify`](server/queues/notify.ts), [`reply`](server/queues/reply.ts) |
| Screenshots | Playwright container and `SCANNER_TOKEN` | [`server/browsers/capture.ts`](server/browsers/capture.ts) with `defineBrowser` |
| Images | External ImageKit CDN | ViteHub [Blob](https://vitehub.dev/docs/blob) in [`nuxt.config.ts`](nuxt.config.ts) |
| [Schedules](https://vitehub.dev/docs/schedule) | Cron routes using `CRON_SECRET` | [`server/schedules/`](server/schedules/): [`tranco`](server/schedules/tranco.ts), [`nuxt-versions`](server/schedules/nuxt-versions.ts), [`outbox`](server/schedules/outbox.ts), [`mentions`](server/schedules/mentions.ts) |
| [Channels](https://vitehub.dev/docs/channels) and [Connections](https://vitehub.dev/docs/connections) | Webhook URL and password in env vars | [`server/channels/`](server/channels/): [`bluesky`](server/channels/bluesky.ts), [`discord`](server/channels/discord.ts), [`sink`](server/channels/sink.ts), and [Bluesky Connection](server/connections/bluesky.ts) |
| Admin CLI | Scripts reading `DATABASE_URL` directly | [`server/operations/scans/`](server/operations/scans/): [`stats`](server/operations/scans/stats.ts), [`submit`](server/operations/scans/submit.ts), [`status`](server/operations/scans/status.ts), [`probe`](server/operations/scans/probe.ts), [`rescan`](server/operations/scans/rescan.ts) |
| Local dev | Three dev processes | One process with `pnpm dev` |

[`server/daemons/firehose.ts`](server/daemons/firehose.ts)

```ts
export default defineDaemon({
  shutdownTimeout: '25s',
  memory: '1GB',
  async run({ signal }) {
    const bluesky = useChannel('bluesky')
    const [error] = await bluesky.firehose({
      collections: ['app.bsky.feed.post'],
      batchSize: 1000,
      batchWait: `${config.firehoseFlushMs}ms`,
      signal,
      async onEvents(events) {
        // ...
        await recordFirehoseBatch(publish, counts, Date.now())
      },
    })
    if (error) throw error
  },
})
```

[`server/browsers/capture.ts`](server/browsers/capture.ts)

```ts
export default defineBrowser({
  network: { access: 'public', enforce: 'requests' },
  viewport: { width: 1280, height: 800 },
  userAgent: 'Mozilla/5.0 (compatible; Tidepool/0.1)',
  run: async (input: { url: string }, { browser }) => {
    const [openError, session] = await browser.open()
    if (openError) throw openError
    const { page } = session
    await page.goto(input.url, { timeout: '30s', waitUntil: 'networkidle' })
    // ...
    return { image: await page.screenshot({ type: 'jpeg', quality: 80 }), pageText }
  },
})
```

[`server/operations/scans/submit.ts`](server/operations/scans/submit.ts) defines an operation once for the CLI, Console MCP, and Agents. Pass `--url <app>` with a Console key to run it against a deployed host.

```ts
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
pnpm exec vitehub daemon get firehose
```

## Run locally

```bash
cp .env.example .env
docker run -d --name tidepool-pg -e POSTGRES_USER=tidepool -e POSTGRES_PASSWORD=tidepool -e POSTGRES_DB=tidepool -p 127.0.0.1:54329:5432 postgres:17
pnpm install
pnpm db:migrate
pnpm dev
```

Set `AI_GATEWAY_API_KEY` in `.env` for hits to appear in the dashboard, because a site is listed only after the vision model grades its screenshot. Run `pnpm test` for the test suite.

## Deploy

Every host deploys from `main` against Postgres. Read [docs/deploy.md](docs/deploy.md) for host setup, operations, channels, tests, and Doctor checks, and [docs/safety.md](docs/safety.md) for scan caps and safety rules.

| Host | Command | Files |
| --- | --- | --- |
| [Cloudflare Workers](https://tidepool.maximogarciamtnez.workers.dev) | `HYPERDRIVE_ID=... MIGRATE_DATABASE_URL=... PUBLIC_URL=... scripts/deploy-cloudflare.sh` | [`deploy-cloudflare.sh`](scripts/deploy-cloudflare.sh) |
| [Vercel](https://tidepool-rouge.vercel.app) | `vercel deploy --prod` | [`vercel.json`](vercel.json) |
| [Docker](https://tidepool.onmax.me) | `scripts/deploy-docker.sh <ssh target> <remote dir> <health url>` | [`deploy-docker.sh`](scripts/deploy-docker.sh), [`compose.yaml`](compose.yaml) |

Try ViteHub at [vitehub.dev](https://vitehub.dev). Published under the [MIT License](LICENSE), ported from [nuxt.fyi](https://github.com/danielroe/nuxt.fyi) by Daniel Roe.
