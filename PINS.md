# ViteHub pins

The app installs every `vite-hub` and `@vite-hub/*` package from one pkg.pr.new build of the ViteHub branch `preview/combined`. `package.json` pins the direct dependencies, and the `overrides` in `pnpm-workspace.yaml` pin the packages that ViteHub installs for itself.

- Combined commit: `e12f67ba65367e53a9ea238a376223e24f2ae053` (`@e12f67b`)
- Base: `origin/main` at `749c3eb81f32`

| PR | Branch | Head |
| --- | --- | --- |
| vite-hub/vitehub#6296 | `feat/daemon` | `d9e5c61` |
| vite-hub/vitehub#6328 | `feat/daemon-cloudflare` | `1129956` |
| vite-hub/vitehub#6331 | `feat/daemon-vercel` | `2bcd1a1` |
| vite-hub/vitehub#6326 | `feat/v7-queue-idempotency-cf` | `5f941b6` |
| vite-hub/vitehub#6322 | `feat/browser-extensions` | `2224286` (its own commit only, cherry-picked: its base #6313 is merged) |
| vite-hub/vitehub#6325 | `feat/v12-schedule-cf-runs` | `c4a2255` |
| vite-hub/vitehub#6349 | `fix/browser-cloudflare-viewport` | `6755bfd` |
| vite-hub/vitehub#6348 | `feat/forms-submit-result` | `92f2c9e` |
| vite-hub/vitehub#6347 | `fix/queue-postgres-database-driver` | `8573859` |
| vite-hub/vitehub#6337 | `feat/channels-idempotency-key` | `63464ef` |
| vite-hub/vitehub#6338 | `feat/channels-send-interval` | `7b63a06` |
| vite-hub/vitehub#6336 | `fix/schedule-run-timeout` | `721bf33` |
| vite-hub/vitehub#6340 | `fix/env-push-new-worker` | `e788479` |
| vite-hub/vitehub#6352 | `fix/forms-unstored-no-table` | `029c384` |

vite-hub/vitehub#6313 (`feat/browser-page-options`) is merged into `main`.

The last commit, `e12f67b`, adds the `preview publish` workflow. It changes no package.

## Refresh

1. Rebuild `preview/combined` from fresh `origin/main` and the open branches, and push it.
2. The branch has one extra commit, the workflow `preview publish`. It publishes to pkg.pr.new on each push, about 5 minutes later. The `ci` gate of `main` is red on the merged PRs, so it cannot publish them.
3. Replace the old sha in `package.json`, `pnpm-workspace.yaml`, and this file, then run `pnpm install`.

When every PR is merged and released, pin the npm version and delete this file.
