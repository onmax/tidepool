# ViteHub pins

The app installs every `vite-hub` and `@vite-hub/*` package from one pkg.pr.new build of the ViteHub branch `preview/combined`. `package.json` pins the direct dependencies, and the `overrides` in `pnpm-workspace.yaml` pin the packages that ViteHub installs for itself.

- Combined commit: `eea466b02e8d56a22a59561f74eb8024ee1e3f2b` (`@eea466b`)
- Base: `origin/main` at `0c970f613d4f`

| PR | Branch | Head |
| --- | --- | --- |
| vite-hub/vitehub#6328 | `feat/daemon-cloudflare` | `c4a9676` |
| vite-hub/vitehub#6326 | `feat/v7-queue-idempotency-cf` | `3f67245` |
| vite-hub/vitehub#6322 | `feat/browser-extensions` | `fc9c325` (its own commits only: its base #6313 is merged) |
| vite-hub/vitehub#6347 | `fix/queue-postgres-database-driver` | `a05e0e3` |
| vite-hub/vitehub#6348 | `feat/forms-submit-result` | `0caa79a` |
| vite-hub/vitehub#6351 | `fix/dev-postgres-migrate-on-start` | `c615f41` |
| vite-hub/vitehub#6346 | `feat/database-config-default-definition` | `7318431` |
| vite-hub/vitehub#6372 | `feat/g22-forms-rate-limit-workers` | `87aeb59` |
| vite-hub/vitehub#6376 | `feat/channels-receive` | `196cf62` |
| vite-hub/vitehub#6379 | `feat/connections-bluesky` | `a44a34e` |
| vite-hub/vitehub#6381 | `feat/channels-bluesky` | `d67b8ca` |
| vite-hub/vitehub#6378 | `feat/agent-chat-on-handlers` | `b98514a` |
| vite-hub/vitehub#6393 | `feat/agent-discord-gateway` | `c1889af` (its own commits only: it carries older copies of #6328, #6376 and #6378) |
| vite-hub/vitehub#6382 | `fix/cli-global-url-flag` | `fccc284` |
| vite-hub/vitehub#6390 | `fix/forms-postgres-store` | `c9d7d75` |
| vite-hub/vitehub#6391 | `fix/blob-vercel-access-mismatch` | `a5bd373` |
| vite-hub/vitehub#6409 | `feat/daemon-instances` | `bd619da` |

The last commit, `eea466b`, adds the `preview publish` workflow. It changes no package.

## Refresh

1. Rebuild `preview/combined` from fresh `origin/main` and the open branches, and push it.
2. The branch has one extra commit, the workflow `preview publish`. It publishes to pkg.pr.new on each push, about 5 minutes later. The `ci` gate of `main` is red on the merged PRs, so it cannot publish them.
3. Replace the old sha in `package.json`, `pnpm-workspace.yaml`, and this file, then run `pnpm install`.

When every PR is merged and released, pin the npm version and delete this file.
