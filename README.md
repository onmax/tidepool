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

Submit a site:

```bash
curl -X POST localhost:3000/_vitehub/forms/submit -H 'content-type: application/json' -d '{"url":"vitehub.dev"}'
curl localhost:3000/api/hits
```

## Layout

| Path | What it holds |
| --- | --- |
| `server/forms/submit.ts` | The submit form. It validates the URL, rate limits by address, stores nothing, and queues the scan. The page gets `{ domain, status, scannedAt }`. |
| `server/queues/` | `detect`, `capture`, `notify`, `reply`. Each is a thin `defineQueue` over a handler in `server/lib/pipeline/`. |
| `server/schedules/` | `tranco`, `nuxt-versions`, `outbox`. |
| `server/databases/default.ts` | The Postgres Database. Its SQL migrations are in `server/databases/default/migrations/`. |
| `server/operations/` | `vitehub scans status`, `stats`, `rescan`, `probe`. |
| `server/lib/` | Pipeline, store, detection, Jetstream, batcher. |
| `server/daemons/` | `firehose`, the Jetstream reader. The cursor lives in `meta.jetstream_cursor` and is mirrored to the Daemon state. |
| `server/browsers/capture.ts` | The screenshot: a 1280x800 JPEG with cookie banners hidden, stored in Blob as `screenshots/<domain>.jpg`. |
| `server/api/_proof/`, `server/queues/proof.ts` | Token-guarded proof routes for retry later and queue concurrency. Not part of the product. |
| `PINS.md` | The ViteHub preview build that the app installs from pkg.pr.new. |

## Safety

- `ALLOW_EXTERNAL_POSTING` stays unset. Bluesky and Discord load only when it is `1`, and they refuse the source project's handle.
- `MAX_DETECTS_PER_HOUR` (60) and `MAX_VISION_PER_DAY` (50) cap the volume.
- `FIREHOSE_ENABLED=0` stops the firehose.
- Every route except the submit form (`/_vitehub/forms/submit`) and the read APIs needs `ACCESS_TOKEN`, as a bearer token or an `access_token` cookie.
- Every response sends `X-Robots-Tag: noindex`.

## Tests

```bash
pnpm test
```
