# ViteHub pins

The app installs every `vite-hub` and `@vite-hub/*` package from one pkg.pr.new build of the ViteHub branch `preview/combined`. `package.json` pins the direct dependencies, and the `overrides` in `pnpm-workspace.yaml` pin the packages that ViteHub installs for itself.

- Combined commit: `a5fee15445f3ac21b85ae8ed695230ca1ddb8091` (`@a5fee15`)
- Base: `origin/main` at `a4982f2ee81f`

| PR | Branch | Head |
| --- | --- | --- |
| vite-hub/vitehub#6296 | `feat/daemon` | `2fce765` |
| vite-hub/vitehub#6328 | `feat/daemon-cloudflare` | `1129956` |
| vite-hub/vitehub#6331 | `feat/daemon-vercel` | `2bcd1a1` |
| vite-hub/vitehub#6326 | `feat/v7-queue-idempotency-cf` | `5f941b6` |
| vite-hub/vitehub#6313 | `feat/browser-page-options` | `2f58316` |
| vite-hub/vitehub#6322 | `feat/browser-extensions` | `2224286` |
| vite-hub/vitehub#6325 | `feat/v12-schedule-cf-runs` | `c4a2255` |

The last commit, `a5fee15`, adds the `preview publish` workflow. It changes no package.

## Refresh

1. Rebuild `preview/combined` from fresh `origin/main` and the open branches, and push it.
2. The branch has one extra commit, the workflow `preview publish`. It publishes to pkg.pr.new on each push, about 5 minutes later. The `ci` gate of `main` is red on the merged PRs, so it cannot publish them.
3. Replace the old sha in `package.json`, `pnpm-workspace.yaml`, and this file, then run `pnpm install`.

When every PR is merged and released, pin the npm version and delete this file.
