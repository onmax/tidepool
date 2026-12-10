# Deploy, operations, and checks

Back to [README](../README.md). See [safety.md](safety.md) for scan caps, egress rules, and posting guards.

## Deploy

Every host deploys from `main`. `nuxt.config.ts` picks the host from `VITEHUB_HOST`, `NITRO_PRESET`, or `VERCEL`, which Vercel sets itself. The few lines that differ per host stay in `nuxt.config.ts`, not in separate branches. Every host needs a Postgres Database.

| Host | Command | What differs |
| --- | --- | --- |
| Vercel | `vercel deploy --prod` | The `firehose` and `discord-gateway/discord` Daemons run in Vercel Daemon containers built from `Dockerfile.vitehub` and `vercel.json`. Every Schedule runs once a day (`outbox` 01:00, `mentions` 02:00, `tranco` 03:00, `nuxt-versions` 04:00 UTC) because Vercel Hobby allows at most daily crons. KV stays in the Postgres Database (`kv: { driver: 'database' }`), and Blob is private. |
| Cloudflare Workers | `HYPERDRIVE_ID=... MIGRATE_DATABASE_URL=... PUBLIC_URL=... scripts/deploy-cloudflare.sh` | A Durable Object runs each Daemon. Images use Photon (`@cf-wasm/photon`). The script builds with `VITEHUB_HOST=cloudflare` and `VITEHUB_MIGRATE_ON_DEPLOY=1`, which migrates the Database, then runs `wrangler deploy`. Wrangler must be on `PATH` and logged in. `vitehub.lock.json` keeps the order of the Durable Object migrations: when a build adds a tag, commit the lock before you deploy. |
| Docker | `scripts/deploy-docker.sh <ssh target> <remote dir> <health url>` | One server runs the app, Queue workers, Schedules, and Daemons, and migrates the Database at startup. Chromium runs in its own `browser` container through the ViteHub Browser sidecar (`docker/sidecar.mjs`). |

A Vercel production build and the Cloudflare script migrate the Database before the new code serves (`migrateOnDeploy`). The Vercel build reads `DATABASE_URL` from the project environment.

The schema is one migration (`server/databases/default/migrations/`) with no upgrade path, because this is demo data. When a pull changes the schema, reset the data and migrate again. For a local `tidepool-pg` container, run `docker rm -f tidepool-pg` and start it again. For Docker Compose, run `docker compose down -v`.

### Environment variables

[`.env.example`](../.env.example) lists the variables that the app reads with their defaults. `server/env.ts` declares the schema with `defineEnv`. The list below adds the variables that each host needs.

- All hosts: `DATABASE_URL`, `VITEHUB_CONNECTIONS_KEY`, `PUBLIC_URL`, and `VITEHUB_CONSOLE_KEY_<NAME>` for `vitehub daemon get --url` and other CLI operations against a deployed app. The other variables in `.env.example` are optional.
- Vercel: `BROWSER_CDP_URL` (a Browserless or Browserbase URL) for screenshots, a connected Vercel Blob store (`BLOB_STORE_ID`), and Vercel Queues. Run `pnpm exec vitehub prepare` with `VITEHUB_HOST=vercel` after you add or change a Daemon, and commit `vercel.json` and `Dockerfile.vitehub`. A production build fails with `DAEMON_VERCEL_CONFIG_STALE` when those files are out of date.
- Cloudflare Workers: `HYPERDRIVE_ID`, `MIGRATE_DATABASE_URL` (a URL reachable from your machine), and `PUBLIC_URL`. The build copies every other non-secret variable of `server/env.ts` set in your shell to Worker `vars`, except the three secrets: `AI_GATEWAY_API_KEY`, `VITEHUB_CONNECTIONS_KEY`, and `DISCORD_BOT_TOKEN`. Push those secrets once with `pnpm exec vitehub env push --host cloudflare --yes`. On the first deploy, pass them with `SECRETS_FILE=<json>` (`wrangler deploy --secrets-file`). The deploy script sets `BLOB_PUBLIC_URL=$PUBLIC_URL/_vitehub/blob` and `FIREHOSE_FLUSH_MS=10000`.
- Docker: `DATABASE_URL` (wired to the `db` service in `compose.yaml`), `VITEHUB_SECRET`, `BROWSER_CDP_TOKEN`, and the variables above in `compose.yaml`. Set `VITEHUB_TRUST_PROXY=1` behind a reverse proxy or tunnel, and `VITEHUB_CONSOLE_KEY_CI` for remote CLI calls.

## Docker

The Docker host runs from `Dockerfile` (multi-stage: `build`, `browser`, `app`) and `compose.yaml` (`app`, `browser`, and `db` services). Run one `app` replica because the `firehose` Daemon holds a Lease.

```bash
VITEHUB_SECRET=... BROWSER_CDP_TOKEN=... docker compose up -d --build
```

The `app` container migrates the Database when it starts and does not serve until the migration applies. A Database from an older schema fails migration because the tables exist; run `docker compose down -v` first. Screenshots and `og:image` files stay in the `blob` volume at `/app/.vitehub/data`.

The `browser` service runs Chromium with its sandbox on (`docker/sidecar.mjs`). See [safety.md](safety.md#egress-and-browser-isolation) for its network and egress setup.

To deploy to a server over SSH, run `scripts/deploy-docker.sh <ssh target> <remote dir> <health url>`, or set `DOCKER_SSH`, `DOCKER_DIR`, and `HEALTH_URL`:

- Sends `git archive HEAD` of a pushed commit, so uncommitted and ignored files stay local.
- Preserves server-only files: `.env*`, `compose.override.yaml` (the server's ports, Database, and networks), `cli.sh`, `conn.sh`, `sample.sh`, `DEPLOYED_COMMIT`, and `.deployed-files`.
- Deletes only files listed in `.deployed-files` from the previous deploy that are absent from `HEAD`.
- Runs `docker compose up -d --build`, writes `DEPLOYED_COMMIT`, and waits up to 5 minutes until the health URL answers 2xx.
- Set `CLI_IMAGE=<tag>` to also build the `build` stage as the image that runs `vitehub` on the server.

## Operations and CLI

The app defines its scan tools once as operations in `server/operations/scans/`. ViteHub names each operation from its path, so `scans/submit.ts` becomes `scans.submit`. The CLI, the ViteHub Console MCP server (`run_operation`), and Agents with the `operations()` capability all call the same files.

Submit a site through the form route or inspect it from the CLI:

```bash
curl -X POST localhost:3000/_vitehub/forms/submit -H 'content-type: application/json' -d '{"url":"vitehub.dev"}'
pnpm exec vitehub scans status vitehub.dev
```

Run operations against the local dev server, or add `--url <app>` with a Console key for a deployed host:

```bash
pnpm exec vitehub scans stats
pnpm exec vitehub scans submit vitehub.dev
pnpm exec vitehub scans status vitehub.dev
pnpm exec vitehub scans probe vitehub.dev
pnpm exec vitehub scans rescan vitehub.dev
pnpm exec vitehub daemon get firehose
```

- `stats`: counts domains, scans, Nuxt hits, errors, versions, signals, and recent activity.
- `submit`: queues a scan the same way the submit form does, and skips domains scanned within `RESCAN_AFTER_MS` (30 days by default).
- `status`: prints the stored scan, sightings, notifications, and Tranco rank for one domain.
- `probe`: runs detection on one domain and prints the result without storing it or taking a screenshot.
- `rescan`: scans a domain again regardless of how recent the last scan is. Supports `--screenshot-only` and `--no-notify`.
- `daemon get firehose`: prints the Daemon's status, holder, heartbeat, restarts, and last error.

From an MCP client connected to the ViteHub Console, call `run_operation` with the app id, operation `scans.submit`, and input `{ domain: "vitehub.dev" }`.

## Channels and Connections

A Channel is a named way in and out of the app. `server/channels/` holds three:

| Channel | What it does |
| --- | --- |
| `sink` | The only place a hit goes. `send({ domain })` writes a `notifications` row and posts nowhere. |
| `bluesky` | Reads mentions of the app's account and replies in the thread. The adapter is `bluesky({ connection: 'bluesky', maxReplay: '25h', replyTo: { dids: () => config.bluesky.replyAllowDids } })`. |
| `discord` | Answers a mention that carries a link in one test server (`DISCORD_TEST_GUILD_ID`). |

The `bluesky` Channel signs in through the Connection in `server/connections/bluesky.ts`. The Connection takes its handle from `BLUESKY_HANDLE`, so `vitehub connections set-key bluesky` refuses an app password for any other account (`CONNECTIONS_KEY_REJECTED`, or `CONNECTIONS_INVALID_PROVIDER` when `BLUESKY_HANDLE` is empty). The app password and session tokens stay sealed with `VITEHUB_CONNECTIONS_KEY`. The Connection grants the `server` actor read access and two writes: `atproto.repo.createRecord` and `atproto.repo.uploadBlob`.

The management API (`connections: { management: true }`) is enabled in production for `set-key`, `inspect`, and `activity`. It accepts requests signed with a Console key, the same key used by `vitehub daemon get --url`:

```bash
printf %s "$APP_PASSWORD" | VITEHUB_CONSOLE_PRIVATE_KEY_CI="$KEY" pnpm exec vitehub connections set-key bluesky --url <app>
```

Bluesky mentions arrive through two paths. The `firehose` Daemon reads Jetstream through `useChannel('bluesky').firehose()` and passes candidate mentions to `useChannel('bluesky').receive()`. The `mentions` Schedule calls `pull()` to catch mentions missed while the Daemon was down, every 5 minutes on Docker and Cloudflare and once a day on Vercel. The Channel keeps both the firehose cursor and the pull cursor; pulling starts at the time of the first pull and reads back at most 25 hours (`maxReplay: '25h'`). Both paths pass the same post URI, so Channels runs the `mention` handler once.

The handler records every mention that carries a link in `reply_requests`. Only a mention from a DID in `BLUESKY_REPLY_ALLOW_DIDS` queues a `reply`; any other author is stored as `ignored`. The adapter checks the same allow-list on `send`, so a reply to any other DID fails with `BLUESKY_REPLY_NOT_ALLOWED`. Each reply sends with `idempotencyKey: reply:<post>:<domain>`, so retries never post twice.

## Layout

| Path | What it holds |
| --- | --- |
| `server/forms/submit.ts` | The public submit form (`/_vitehub/forms/submit`). Validates the URL, rate limits by address, and queues the scan. Returns `{ domain, status, scannedAt }`. |
| `server/queues/` | Four `defineQueue` files: `detect` (concurrency 8), `capture` (concurrency 2), `notify` (concurrency 1), and `reply` (concurrency 2). Each wraps a handler in `server/lib/pipeline/`. |
| `server/schedules/` | Four `defineSchedule` files: `tranco` (daily), `nuxt-versions` (daily), `outbox` (every 5 minutes, daily on Vercel), and `mentions` (every 5 minutes, daily on Vercel). |
| `server/channels/`, `server/connections/` | The `sink`, `bluesky`, and `discord` Channels, and the Bluesky Connection. |
| `server/daemons/firehose.ts` | Reads Jetstream through `useChannel('bluesky').firehose()`. The Channel keeps the cursor. |
| `server/browsers/capture.ts` | 1280x800 JPEG screenshot with cookie banners and overlays hidden, stored in Blob as `screenshots/<domain>/<time>.jpg` (one key per capture). |
| `server/operations/scans/` | `vitehub scans submit`, `status`, `stats`, `rescan`, `probe`. The folder gives the section and the file gives the verb. |
| `server/env.ts` | Typed environment schema (`defineEnv`) read by server code, builds, and `vitehub env push`. |
| `nuxt.config.ts`, `server/databases/default/migrations/` | Postgres Database configured in `vitehub.database` with hand-written SQL migrations. |
| `server/lib/` | Pipeline, store, detection, vision, notifications, and ingest helpers. |

## Tests

```bash
pnpm test
pnpm test:types
```

`pnpm test` runs `server/lib/**/*.test.ts` under Node with `--conditions=workerd --import vite-hub/test/register`. Under the `workerd` condition, `publicFetch` calls `globalThis.fetch`, which tests stub. Tests use `setupViteHubTest()` from `vite-hub/test` against an in-memory Postgres database (`@electric-sql/pglite`) and a fake Browser (`hub.setBrowser('capture', ...)`).

Then `pnpm test:node` runs `test/node/*.test.ts` against the Node builds:

- `public-fetch.test.ts`: mocks `dns.lookup` with a private IP (`10.0.0.5`) and checks that `detectDomain` stores the scan as `blocked` (`egress-blocked`).
- `capture.test.ts`: runs the `capture` Browser Definition in a real Chromium against a local fixture server with `createBrowser({ driver: localBrowser({ sandbox: false }) })`. Checks both JPEG and page text capture and refusal of `127.0.0.1` under the public network policy. Skips when no Chromium is found; set `BROWSER_EXECUTABLE_PATH` to use one.
- `route-rules.test.ts`: checks that no `routeRules` entry overrides the `cache-control` header set by `/api/hits`.

`pnpm test:types` runs `nuxt typecheck`.

## Doctor

```bash
pnpm check:doctor
```

Runs `vite-doctor --extends strict`. The app has no `doctor.config.json`. Each exception is a `// doctor-disable-next-line <rule> -- <reason>` comment above the line:

- `typescript/evidence/no-caller-chosen-result-type` on `query<T>` and `one<T>` in `server/lib/db/client.ts` and `server/lib/db/vitehub.ts`: each caller states the row type of its own SQL.
