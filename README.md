# tidepool

A Nuxt app on `vite-hub/nuxt`. It finds sites built with Nuxt, scans them, and shows the hits in a dashboard.

This is a demo port of [nuxt.fyi](https://github.com/danielroe/nuxt.fyi) by Daniel Roe to [ViteHub](https://vitehub.dev). It runs the same code on Cloudflare Workers, Vercel and Docker. A hit goes to a `sink` Channel, which writes a row in `notifications` and posts nowhere. The only live replies answer a mention, and only for an allow-listed Bluesky account or in one Discord test server.

## Run it

```bash
cp .env.example .env
docker run -d --name tidepool-pg -e POSTGRES_USER=tidepool -e POSTGRES_PASSWORD=tidepool -e POSTGRES_DB=tidepool -p 127.0.0.1:54329:5432 postgres:17
pnpm install
pnpm db:migrate
pnpm dev
```

The schema is one migration, and it changes with no upgrade path: this is demo data. When a pull moves the schema, reset the data and migrate again. For the container above, run `docker rm -f tidepool-pg` and start it again; for Docker, run `docker compose down -v`.

Submit a site, then read its scan:

```bash
curl -X POST localhost:3000/_vitehub/forms/submit -H 'content-type: application/json' -d '{"url":"vitehub.dev"}'
pnpm exec vitehub scans status vitehub.dev
```

The dashboard and `/api/hits` list a Nuxt site only after the vision model has read its screenshot, so they stay empty until you set `AI_GATEWAY_API_KEY` in `.env`.

## Deploy

Every host deploys from `main`. `nuxt.config.ts` picks the host from `VITEHUB_HOST`, `NITRO_PRESET`, or `VERCEL`, which Vercel sets itself. The few lines that differ per host sit there, not in branches. Every host needs a Postgres Database.

| Host | Command | What differs |
| --- | --- | --- |
| Vercel | `DATABASE_URL=<production url> pnpm db:migrate`, then `vercel deploy --prod` | The `firehose` and `discord-gateway/discord` Daemons run in Vercel Daemon containers, from `Dockerfile.vitehub` and `vercel.json`. Every Schedule runs once a day, because Hobby allows no more. KV stays in the Database, and Blob is private. |
| Cloudflare | `HYPERDRIVE_ID=... MIGRATE_DATABASE_URL=... PUBLIC_URL=... scripts/deploy-cloudflare.sh` | A Durable Object runs each Daemon. Images use Photon. The script migrates, builds with `VITEHUB_HOST=cloudflare` and runs `wrangler deploy`. Wrangler must be on `PATH` and logged in. `wrangler.json` keeps the order of the Durable Object migrations of the deployed Worker: when a build adds a class, add its tag at the end. |
| Docker | `scripts/deploy-docker.sh <ssh target> <remote dir> <health url>`, see [Docker](#docker) | One server runs the app, the Queue workers, the Schedules and the Daemons, and migrates the Database when it starts. Chromium runs in its own container. |

Vercel and Cloudflare do not migrate the Database when they deploy, so migrate it from your machine first. The Cloudflare script does it.

Environment, by name. [`.env.example`](.env.example) lists the variables that the app reads, with their defaults. The lines below add the ones that only one host needs.

- All hosts: `DATABASE_URL`, `VITEHUB_CONNECTIONS_KEY`, `PUBLIC_URL`, and `VITEHUB_CONSOLE_KEY_<NAME>` for `vitehub daemon get --url` and the other CLI operations on a deployed app. The other variables in `.env.example` are optional.
- Vercel: `BROWSER_CDP_URL` (a Browserless or Browserbase URL) for screenshots, a connected Vercel Blob store (`BLOB_STORE_ID`), and Vercel Queues. Run `pnpm exec vitehub prepare` with `VITEHUB_HOST=vercel` after you add or change a Daemon, and commit `vercel.json` and `Dockerfile.vitehub`. A production build fails with `DAEMON_VERCEL_CONFIG_STALE` when they are out of date.
- Cloudflare: `HYPERDRIVE_ID` and `MIGRATE_DATABASE_URL` (a URL that your machine can reach) for the script, and `PUBLIC_URL`. The build copies every other variable of `.env.example` that is set in your shell to the Worker `vars`, except the secrets: `AI_GATEWAY_API_KEY`, `VITEHUB_CONNECTIONS_KEY` and `DISCORD_BOT_TOKEN`. Push those once with `pnpm exec vitehub env push --host cloudflare --yes`. On the first deploy, pass them with `SECRETS_FILE=<json>`. The build requires `DISCORD_BOT_TOKEN`; without Discord, set it to an empty string, and the Discord Channel stays off. The script sets `FIREHOSE_FLUSH_MS=10000`.
- Docker: `DATABASE_URL` and the variables above, in `compose.yaml`.

## Docker

The Docker host runs from `Dockerfile` and `compose.yaml`. See those files for the services and the variables that they pass.

```bash
VITEHUB_SECRET=... docker compose up -d --build
```

The app migrates the Database when it starts, and does not serve until the migration applies. A Database from an older schema fails it, because the tables exist: run `docker compose down -v` first.

To deploy to a server over SSH, run `scripts/deploy-docker.sh <ssh target> <remote dir> <health url>`, or set `DOCKER_SSH`, `DOCKER_DIR` and `HEALTH_URL`. The script sends `git archive HEAD` of a pushed commit, runs `docker compose up -d --build` on the server, writes `DEPLOYED_COMMIT`, and waits until the health URL answers. It never writes or deletes the files that only the server keeps: `.env*`, `compose.override.yaml` (the server's ports, Database and networks), `cli.sh`, `conn.sh` and `sample.sh`. It deletes only the files that the previous deploy sent and HEAD no longer has, from the list in `.deployed-files`. Set `CLI_IMAGE=<tag>` to also build the `build` stage, the image that runs `vitehub` on the server.

## Try it

The app defines its scan tools once, as operations in `server/operations/scans/`. The CLI, the Console MCP server (`run_operation`) and Agents all call the same files. ViteHub names each operation from its path, so `scans/submit.ts` is `scans.submit`.

With the dev server running, or with `--url <app>` for a deployed app:

```bash
pnpm exec vitehub scans stats
pnpm exec vitehub scans submit vitehub.dev
pnpm exec vitehub scans status vitehub.dev
pnpm exec vitehub scans probe vitehub.dev
pnpm exec vitehub scans rescan vitehub.dev
```

`submit` queues a scan the same way the page does, and skips a domain that was scanned in the last 30 days. `probe` scans a domain and prints the result without storing it. `rescan` ignores how recent the last scan is.

An MCP client of the ViteHub Console calls the same operations. Ask it to use `run_operation` with the app id, operation `scans.submit` and input `{ domain: "vitehub.dev" }`. An Agent that has the `operations()` capability gets each operation as a tool.

## Channels and Connections

A Channel is a named way in and out of the app. `server/channels/` holds three.

| Channel | What it does |
| --- | --- |
| `sink` | The only place a hit goes. `send({ domain })` writes a `notifications` row. It posts nowhere. |
| `bluesky` | Reads mentions of the app's account and replies in the thread. The adapter is `bluesky({ connection: 'bluesky', replyTo })`. |
| `discord` | Answers a mention that carries a link, in one test server. |

The `bluesky` Channel signs in through the Connection in `server/connections/bluesky.ts`. The Connection takes its handle from `BLUESKY_HANDLE`, so `vitehub connections set-key bluesky` refuses an app password for any other account. The key and the session tokens stay sealed with `VITEHUB_CONNECTIONS_KEY`. The Connection grants the `server` actor read access and two writes: `atproto.repo.createRecord` and `atproto.repo.uploadBlob`.

The management API that `set-key`, `inspect` and `activity` call is on in production. It accepts a request signed with a Console key, the same key as `vitehub daemon get --url`.

```bash
printf %s "$APP_PASSWORD" | VITEHUB_CONSOLE_PRIVATE_KEY_CI="$KEY" pnpm exec vitehub connections set-key bluesky --url <app>
```

Mentions come in two ways. The firehose Daemon gives a post that mentions the account to `useChannel('bluesky').receive()`. The `mentions` Schedule calls `pull()` to catch what the firehose missed, every five minutes on Docker and Cloudflare and once a day on Vercel. The Channel keeps the pull cursor, starts at the time of the first pull, and reads back at most 25 hours. Both paths give the same post URI, so Channels runs the `mention` handler once.

The handler records every mention that has a link. It queues a `reply` only when the author's DID is in `BLUESKY_REPLY_ALLOW_DIDS`. The adapter checks the same list on `send`, so a reply to any other DID fails with `BLUESKY_REPLY_NOT_ALLOWED` even if the handler had a bug. A reply sends with `idempotencyKey: reply:<post>:<domain>`, so a retry never posts twice.

## Layout

| Path | What it holds |
| --- | --- |
| `server/forms/submit.ts` | The submit form. It validates the URL, rate limits by address, stores nothing, and queues the scan. The page gets `{ domain, status, scannedAt }`. |
| `server/queues/` | `detect`, `capture`, `notify`, `reply`. Each is a thin `defineQueue` over a handler in `server/lib/pipeline/`. |
| `server/schedules/` | `tranco`, `nuxt-versions`, `outbox`, `mentions`. |
| `server/channels/`, `server/connections/` | The `sink`, `bluesky` and `discord` Channels, and the Bluesky Connection. |
| `nuxt.config.ts`, `server/databases/default/migrations/` | The Postgres Database is set in `vitehub.database`, with no Definition file. Its SQL migrations are in `server/databases/default/migrations/`. |
| `server/operations/scans/` | `vitehub scans submit`, `status`, `stats`, `rescan`, `probe`. The folder gives the section and the file gives the verb. |
| `server/lib/` | Pipeline, store, detection, Jetstream, batcher. |
| `server/daemons/` | `firehose`, the Jetstream reader. Its cursor is the Daemon state, so `vitehub daemon get firehose` shows it. |
| `server/browsers/capture.ts` | The screenshot: a 1280x800 JPEG with cookie banners hidden, stored in Blob as `screenshots/<domain>/<time>.jpg`, one key per capture. |
| `PINS.md` | The ViteHub commit that the app installs from pkg.pr.new, and what is still open. |

## Safety

- A hit never goes live. The `sink` Channel writes a row.
- A Bluesky reply goes only to a DID in `BLUESKY_REPLY_ALLOW_DIDS`. The Connection signs in only as `BLUESKY_HANDLE`. Leave both empty to turn Bluesky off.
- The Discord bot answers only in `DISCORD_TEST_GUILD_ID`.
- `MAX_DETECTS_PER_HOUR` (60) caps the scans from the firehose and the submit form together, and `MAX_FIREHOSE_DETECTS_PER_HOUR` (40) is the most of those that the firehose can use, so a busy firehose never blocks a submission. `MAX_VISION_PER_DAY` (50) caps the screenshots, and `MAX_SUBMIT_VISION_PER_DAY` (20) is the most of those that submitted sites can use.
- `FIREHOSE_ENABLED=0` stops the firehose. It runs by default, and `.env.example` turns it off for a local run.
- Pages, the read APIs, Blob images and the submit form are public. The Rate Limit primitive allows 5 submissions per minute per address. A submission that finds the whole hour's detect budget spent queues nothing and answers `busy`.
- A screenshot is taken only when `AI_GATEWAY_API_KEY` is set, and is stored in Blob only after the vision model has read it. A page or reply never shows a screenshot that has no verdict. An `nsfw` one is blurred on the page and marked as a spoiler or with a self-label in a reply.
- The Connections management API, the operations and the CLI go through ViteHub's own routes, which check the Console key.
- Every fetch of a URL from a post or a page goes through `publicFetch`, and the screenshot Browser runs with `network: 'public'`. A site that resolves or redirects to a private address is stored as a `blocked` scan (`egress-blocked`) and is not retried.
- With `compose.yaml`, Chromium runs in its own `browser` container with its sandbox on. That container holds no secrets, and its networks reach the internet and the app's CDP client, not the database. The app sets `BROWSER_CDP_URL=http://browser:9222`. ViteHub did not start that Chromium, so the capture Definition sets `network: { access: 'public', enforce: 'requests' }`, and ViteHub checks the URL of each request. That check does not see WebSockets or service workers, so every Chromium connection also goes through `docker/egress-proxy.mjs` in the same container. The proxy resolves each host, refuses private, loopback and link-local addresses, and connects to the address it checked. WebRTC may not send UDP around it.
- Every response sends `X-Robots-Tag: noindex`, and every page has `<meta name="robots" content="noindex">`.

## Tests

```bash
pnpm test
```

The `server/lib` tests run Node with `--conditions=workerd`, so `publicFetch` uses the build that calls `globalThis.fetch`, and the tests stub that function. Then `pnpm test:node` runs `test/node` on the Node builds:

- `public-fetch.test.ts` gives a host a private DNS answer and checks that the scan stores it as blocked.
- `capture.test.ts` runs the `capture` Browser Definition in a real Chromium against a page that it serves, with `createBrowser({ driver: localBrowser() }).run(definition, input)`. The test is skipped when no Chromium is found; set `BROWSER_EXECUTABLE_PATH` to use one.

## Doctor

```bash
pnpm check:doctor
```

The app has no `doctor.config.json`. Each exception is a `// doctor-disable-next-line <rule> -- <reason>` comment on the line above the code:

- `no-process-env-in-server` in `server/lib/config.ts`: it is the one module that reads env vars. `useRuntimeConfig()` needs the Nitro app, and the plain Node tests import this module without it.
- `no-caller-chosen-result-type` on the `query<T>` and `one<T>` signatures in `server/lib/db/client.ts`, `server/lib/db/vitehub.ts` and `server/utils/db.ts`: each caller gives the row type of its own SQL.
