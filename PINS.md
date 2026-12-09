# ViteHub pins

The app installs every `vite-hub` and `@vite-hub/*` package from one pkg.pr.new build of vite-hub/vitehub. `package.json` pins the direct dependencies, and the `overrides` in `pnpm-workspace.yaml` pin the packages that ViteHub installs for itself. `vite-doctor` is pinned to `https://pkg.pr.new/vite-doctor@494887d`.

- Pinned commit: `0749875` (`@0749875`), the head of vite-hub/vitehub#6503 (`publicFetch`). It is `main` at `3347821` plus vite-hub/vitehub#6508, #6503 and #6506 (`defineBrowser({ network: 'public' })`, merged into #6503). `main` alone has no `publicFetch` and no Browser `network` option, so the app cannot pin `main` until #6503 merges.
- The app uses from this build: `publicFetch` and `network: 'public'` (#6503, #6506), `createBrowser({ driver }).run(definition, input)` in `test/node/capture.test.ts` (#6548), Queue `retries` from a shared constant (#6521), and `setConnectionsRuntimeConfig` (#6498).

`server/forms/submit.ts` keeps `store: false`. Forms now uses the inline Postgres dialect (#6526), but a stored Form adds a contribution to the default Database, and then `@vite-hub/agent` adds its 6 invocation and chat stream tables too, although the app has no Agent. The app stores each submitted domain itself, so the Forms table would add nothing.

## Waiting on merge

Each of these has a pkg.pr.new build, but the build does not swap in as one package on top of `0749875`:

| PR | What the app would change | Why it waits |
| --- | --- | --- |
| #6550 Blob `get(path, { maxBytes })`, on #6539 runtime `readBody` | Drop the size checks in `server/lib/notify/image.ts` and `server/lib/capped-body.ts`. | Needs `@vite-hub/blob` and `@vite-hub/runtime` from a branch without #6503, so `publicFetch` goes away. |
| #6546 Queue `dedupeFor` | Replace the day keys in `server/lib/pipeline/keys.ts`. | Its `@vite-hub/queue` predates #6521, so the shared `PIPELINE_RETRIES` constant fails the Cloudflare and Vercel builds. |
| #6476 Rate Limit `useRateLimit(name, { limit, window }).check(key)` and `decision.refund()` | Replace `claimBudget` and `releaseBudget` in `server/lib/store.ts`. | Changes `@vite-hub/internal` and `vite-hub` too, so it needs another umbrella build. |
| #6543 Browser `networkidle` | Replace `domSettled` in `server/browsers/capture.ts`. | Its `@vite-hub/browser` has no `network: 'public'` (#6506). |
| #6544 CDP by host name | Drop the Host rewrite in `docker/browser.mjs`. | Same: no `network: 'public'`. |

No build yet: Queue outbox #6529 (would delete `server/lib/pipeline/outbox.ts`), test fakes #6540 (would drop `setScreenshotter`, `setBlobReader` and `setDb`), CDP local proxy #6537.

## Refresh

1. Pick a commit that pkg.pr.new has built and that has every PR above that the app uses.
2. Replace the old sha in `package.json`, `pnpm-workspace.yaml`, and this file, then run `pnpm install`.

When the packages are released, pin the npm version and delete this file.
