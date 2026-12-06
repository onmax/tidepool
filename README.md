# tidepool

A Nuxt app on `vite-hub/nuxt`. It finds sites built with Nuxt, scans them, and shows the hits in a dashboard.

Private. It posts nowhere. The only notification channel is a row in `notifications`.

## Run it

```bash
cp .env.example .env
docker run -d --name tidepool-pg -e POSTGRES_USER=tidepool -e POSTGRES_PASSWORD=tidepool -e POSTGRES_DB=tidepool -p 127.0.0.1:54329:5432 postgres:17
pnpm install
pnpm dev
```

Submit a site. The submit form needs the token (see Safety):

```bash
curl -X POST localhost:3000/_vitehub/forms/submit -H "authorization: Bearer $ACCESS_TOKEN" -H 'content-type: application/json' -d '{"url":"vitehub.dev"}'
curl localhost:3000/api/hits
```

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

## Layout

| Path | What it holds |
| --- | --- |
| `server/forms/submit.ts` | The submit form. It validates the URL, rate limits by address, stores nothing, and queues the scan. The page gets `{ domain, status, scannedAt }`. |
| `server/queues/` | `detect`, `capture`, `notify`, `reply`. Each is a thin `defineQueue` over a handler in `server/lib/pipeline/`. |
| `server/schedules/` | `tranco`, `nuxt-versions`, `outbox`. |
| `nuxt.config.ts`, `server/databases/default/migrations/` | The Postgres Database is set in `vitehub.database`, with no Definition file. Its SQL migrations are in `server/databases/default/migrations/`. |
| `server/operations/scans/` | `vitehub scans submit`, `status`, `stats`, `rescan`, `probe`. The folder gives the section and the file gives the verb. |
| `server/lib/` | Pipeline, store, detection, Jetstream, batcher. |
| `server/daemons/` | `firehose`, the Jetstream reader. The cursor lives in `meta.jetstream_cursor` and is mirrored to the Daemon state. |
| `server/browsers/capture.ts` | The screenshot: a 1280x800 JPEG with cookie banners hidden, stored in Blob as `screenshots/<domain>.jpg`. |
| `server/api/_proof/`, `server/queues/proof.ts` | Token-guarded proof routes for retry later and queue concurrency. Not part of the product. |
| `PINS.md` | The ViteHub preview build that the app installs from pkg.pr.new. |

## Safety

- `ALLOW_EXTERNAL_POSTING` stays unset. Bluesky and Discord load only when it is `1`, and they refuse the source project's handle.
- `MAX_DETECTS_PER_HOUR` (60) and `MAX_VISION_PER_DAY` (50) cap the volume.
- `FIREHOSE_ENABLED=0` stops the firehose.
- Pages, the read APIs and Blob images are public. `/api/_proof/*`, every other `/api/` route and the submit form (`/_vitehub/forms/submit`) need `ACCESS_TOKEN`, as a bearer token or an `access_token` cookie. The operations and the CLI go through ViteHub's own routes, which check the Console key.
- The submit form stays behind the token until the Forms rate limit holds on Workers (vite-hub/vitehub#6372).
- Every response sends `X-Robots-Tag: noindex`, and every page has `<meta name="robots" content="noindex">`.

## Tests

```bash
pnpm test
```
