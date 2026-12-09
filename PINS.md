# ViteHub pins

The app installs every `vite-hub` and `@vite-hub/*` package from one pkg.pr.new build of vite-hub/vitehub. `package.json` pins the direct dependencies, and the `overrides` in `pnpm-workspace.yaml` pin the packages that ViteHub installs for itself. `vite-doctor` is pinned to `https://pkg.pr.new/vite-doctor@e28db9c` (main, with vite-doctor#960).

- Pinned commit: `c8a1b12` (`@c8a1b12`), vite-hub/vitehub `main`.
- The app uses from this build:
  - `publicFetch` and Browser `network: 'public'` (#6503, #6506), enforced on local Chromium too (#6537). `network: { access: 'public', enforce: 'requests' }` (#6582, landed with #6567) on the capture browser, because the Docker Chromium sends every connection through the public-only proxy `docker/egress-proxy.mjs`.
  - `db.$query(sql, params)` and `tx.$query` (#6563) in `server/lib/db/vitehub.ts`. The SQL casts every `bigint` column it reads (`::float8`, `::int`), so node-postgres and PGlite return the same types.
  - `setupViteHubTest()` runs the Postgres Database on in-memory PGlite with its migrations (#6581).
  - Blob `get(path, { maxBytes })` (#6550) in `server/lib/notify/image.ts`.
  - `readBody(response, { maxBytes, as: 'bytes' })` for the og:image (#6539).
  - `vite-hub/test`: `setupViteHubTest()`, `hub.setBrowser()`, `hub.browserRuns` and the Blob test store (#6540). The lib tests run with `--import vite-hub/test/register`.
  - Channels `pull()` keeps the Bluesky cursor and starts at now (#6517).
  - `connections: { management: true }` accepts a request signed with a Console key (#6519).
  - `page.goto(url, { waitUntil: 'networkidle' })` (#6543).
  - CDP by host name: `docker/browser.mjs` is a plain TCP forward (#6544).
  - Queue `send(payload, { idempotencyKey, dedupeFor: '24h' })` (#6546).
  - `createBrowser({ driver }).run(definition, input)` in `test/node/capture.test.ts` (#6548), Queue `retries` from a shared constant (#6521), and `setConnectionsRuntimeConfig` (#6498).

`server/forms/submit.ts` keeps `store: false`. A stored Form adds a contribution to the default Database, and then `@vite-hub/agent` adds its 6 invocation and chat stream tables too, although the app has no Agent. The app stores each submitted domain itself, so the Forms table would add nothing.

## Gaps

| Kept | Why | The API an agent would guess |
| --- | --- | --- |
| `::float8` and `::int` casts on every `bigint` read | The PGlite stand-in (#6581) reads `int8` as a number, and node-postgres reads it as a string. A missing cast passes the tests and breaks on the hosts. | The test Database reads `int8` as the configured driver does. |
| An empty `DISCORD_BOT_TOKEN` secret on the Cloudflare Worker | #6573 turns the Channel off at runtime without a token, but `@vite-hub/channels` `src/env/channel-env.ts` marks `botToken` `requiredUnless: ['adapter', 'adapter.botToken']`, so the Cloudflare build still lists `DISCORD_BOT_TOKEN` in the required Worker secrets and `wrangler deploy` fails without it. | Without the token, the Discord Channel is off and the build requires no secret. |
| `enforce: 'requests'` and `docker/egress-proxy.mjs` | ViteHub cannot enforce `connections` on a CDP sidecar, so the app runs its own public-only proxy in front of Docker Chromium. | `cdpBrowser({ egressProxy: true })`, or a ViteHub browser sidecar that enforces the network. |
| `readTextPrefix` in `server/lib/text-prefix.ts` | `readBody` throws `RUNTIME_BODY_TOO_LARGE` past `maxBytes`. The scanners need the first bytes of a large page. | `readBody(response, { maxBytes, as: 'text', truncate: true })` |

## Waiting on merge

| PR | What the app would change |
| --- | --- |
| #6476 Rate Limit `useRateLimit(name, { limit, window }).check(key)` and `decision.refund()` | Replace `claimBudget` and `releaseBudget` in `server/lib/store.ts`. Merged on `main` in `b0f61de`, which pkg.pr.new has not built yet. |
| #6529 Queue outbox | Delete `server/lib/pipeline/outbox.ts`. |

## Refresh

1. Walk back from `main` to the newest commit that pkg.pr.new has built: `curl -I https://pkg.pr.new/vite-hub/vitehub/vite-hub@<sha7>` returns 200.
2. Replace the old sha in `package.json`, `pnpm-workspace.yaml`, and this file, then run `pnpm install`.

When the packages are released, pin the npm version and delete this file.
