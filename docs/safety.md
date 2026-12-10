# Safety and limits

Back to [README](../README.md). See [deploy.md](deploy.md) for host setup, channels, and tests.

## Posting and account boundaries

- **No live hit posts.** Hits go only to `server/channels/sink.ts`, which writes a row to `notifications` and posts nowhere.
- **Bluesky allow-list and scoped Connection.** `server/connections/bluesky.ts` locks sign-in to `BLUESKY_HANDLE` (any other account fails with `CONNECTIONS_KEY_REJECTED`) and grants the `server` actor read access plus two writes: `atproto.repo.createRecord` and `atproto.repo.uploadBlob`. Replies go only to DIDs in `BLUESKY_REPLY_ALLOW_DIDS`. Mentions from other DIDs are stored as `ignored` and never queued. The `bluesky` Channel adapter checks the same list on `send` and refuses any other DID with `BLUESKY_REPLY_NOT_ALLOWED`. Leave `BLUESKY_HANDLE` and `BLUESKY_REPLY_ALLOW_DIDS` empty to turn Bluesky off.
- **One Discord test server.** `server/channels/discord.ts` answers human `@`-mentions that carry a link only in `DISCORD_TEST_GUILD_ID`, checked at receive time and again at send time. One mention queues at most one scan, and no Agent runs on mention text. Without `DISCORD_BOT_TOKEN`, the Discord Channel is off.
- **Firehose switch.** `FIREHOSE_ENABLED=0` stops `server/daemons/firehose.ts` from reading Jetstream (the Daemon idles until aborted). The default is enabled; `.env.example` sets `FIREHOSE_ENABLED=0` for local runs.

## Scan caps and rate limits

All four caps live in `server/env.ts`, and Postgres tracks them in the `budgets` table:

| Variable | Default | Scope |
| --- | --- | --- |
| `MAX_DETECTS_PER_HOUR` | `60` | Total detections per hour from the firehose and the submit form together. |
| `MAX_FIREHOSE_DETECTS_PER_HOUR` | `40` | Maximum share of the hourly detect budget that firehose detections and redirects can use, reserving the rest for submissions. |
| `MAX_VISION_PER_DAY` | `50` | Total vision calls per day (screenshots and `og:image` checks). |
| `MAX_SUBMIT_VISION_PER_DAY` | `20` | Maximum share of the daily vision budget that submitted sites can use. |

Pages, the read APIs, Blob images, and the submit form (`/_vitehub/forms/submit`) are public. The ViteHub Rate Limit allows 5 submissions per minute per address. A submission that hits an exhausted hourly detect budget queues nothing and returns `status: 'busy'`.

## Vision moderation

- Tidepool takes a screenshot only when `AI_GATEWAY_API_KEY` is set.
- `server/lib/scan/screenshot.ts` sends the screenshot and extracted page text to the vision model before storing the image in Blob (`screenshots/<domain>/<time>.jpg`). If the model returns no verdict, tidepool stores nothing.
- The dashboard and `/api/hits` list a Nuxt site only after it has a moderation verdict (`nsfw_label IS NOT NULL`) and a stored image. A page or reply never shows an unmoderated screenshot.
- If the provider refuses an image via its content filter, tidepool stores the label as `nsfw`.
- The dashboard blurs `nsfw` images, Bluesky replies add a `porn` self-label (`sexual` for `suggestive`), and Discord replies attach `SPOILER_*` files with `<url>` so Discord does not unfurl the link.

## Egress and Browser isolation

- **HTTP egress guard.** Every external fetch of a URL from a post or page uses `publicFetch` (`vite-hub/runtime/fetch`).
- **Browser network policy.** `server/browsers/capture.ts` declares `network: { access: 'public', enforce: 'requests' }`, because Cloudflare Browser Run and remote browser services on Vercel enforce request-level checks and refuse `connections` at build time. Local Chromium applies per-connection checks.
- **Blocked outcomes.** Tidepool stores any site that resolves or redirects to a private, loopback, or link-local address as a `blocked` scan (`block_signal: 'egress-blocked'`) and does not retry it.
- **Docker Browser sidecar.** With `compose.yaml`, Chromium runs in its own `browser` container with its sandbox on (`cap_add: [SYS_ADMIN]`, `no-new-privileges:true`, user `node`), started by the ViteHub Browser sidecar (`docker/sidecar.mjs`). That container holds no secrets except `BROWSER_CDP_TOKEN`, and its networks (`browser-internet` and internal `cdp`) reach only the internet and the app's CDP client, not the `data` network or Postgres. The `app` service sets `BROWSER_CDP_URL=http://browser:9222` and `BROWSER_CDP_EGRESS=vitehub-sidecar`. Every Chromium connection goes through the ViteHub egress proxy, which refuses private, loopback, and link-local addresses. Set `BROWSER_CDP_TOKEN` to a long random value in the host `.env`.

## Admin routes and search indexing

- The Connections management API (`set-key`, `inspect`, `activity`), operations, and remote CLI calls (`--url <app>`) run through ViteHub routes signed with a Console key (`VITEHUB_CONSOLE_KEY_<NAME>`).
- Every HTTP response sends `X-Robots-Tag: noindex` (`routeRules` in `nuxt.config.ts`), and every page renders `<meta name="robots" content="noindex">`.
