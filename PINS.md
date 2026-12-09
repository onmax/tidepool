# ViteHub pins

The app installs every `vite-hub` and `@vite-hub/*` package from one pkg.pr.new build of vite-hub/vitehub. `package.json` pins the direct dependencies, and the `overrides` in `pnpm-workspace.yaml` pin the packages that ViteHub installs for itself. `vite-doctor` is pinned to `https://pkg.pr.new/vite-doctor@e28db9c` (main, with vite-doctor#960).

- Pinned commit: `6ef3678` (`@6ef3678`), vite-hub/vitehub `main`.
- The app uses from this build:
  - `publicFetch` and Browser `network: 'public'` (#6503, #6506), enforced on local Chromium too (#6537).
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
| `setDb` in the lib tests | `setupViteHubTest()` gives a stand-in only to a local SQLite Database. The app's Database is Postgres, and its SQL does not run on SQLite. | `setupViteHubTest()` runs a Postgres Database on in-memory PGlite with its migrations. |
| An empty `DISCORD_BOT_TOKEN` secret on the Cloudflare Worker | #6492 makes the Discord Channel env required, so the Cloudflare build lists `DISCORD_BOT_TOKEN` in the required Worker secrets and `wrangler deploy` fails. #6573 turns the Channel off at runtime without a token, but the build still asks for one. | Without the token, the Discord Channel is off and the build requires no secret. |
| `BROWSER_CDP_PUBLIC_NETWORK=requests` on Docker and Vercel | #6537 refuses `network: 'public'` on a CDP browser that ViteHub did not start, unless this mode is set. | None: the app must choose the weaker check. |
| `readTextPrefix` in `server/lib/text-prefix.ts` | `readBody` throws `RUNTIME_BODY_TOO_LARGE` past `maxBytes`. The scanners need the first bytes of a large page. | `readBody(response, { maxBytes, as: 'text', truncate: true })` |

## Waiting on merge

| PR | What the app would change |
| --- | --- |
| #6550 Blob `get(path, { maxBytes })` | Drop the head and size check in `server/lib/notify/image.ts`. |
| #6476 Rate Limit `useRateLimit(name, { limit, window }).check(key)` and `decision.refund()` | Replace `claimBudget` and `releaseBudget` in `server/lib/store.ts`. |
| #6529 Queue outbox | Delete `server/lib/pipeline/outbox.ts`. |

## Refresh

1. Walk back from `main` to the newest commit that pkg.pr.new has built: `curl -I https://pkg.pr.new/vite-hub/vitehub/vite-hub@<sha7>` returns 200.
2. Replace the old sha in `package.json`, `pnpm-workspace.yaml`, and this file, then run `pnpm install`.

When the packages are released, pin the npm version and delete this file.
