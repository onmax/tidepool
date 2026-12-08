# ViteHub pins

The app installs every `vite-hub` and `@vite-hub/*` package from one pkg.pr.new build of vite-hub/vitehub. `package.json` pins the direct dependencies, and the `overrides` in `pnpm-workspace.yaml` pin the packages that ViteHub installs for itself.

- Pinned commit: `d7df045` (`@d7df045`), the build of vite-hub/vitehub#6506 (egress guard: `publicFetch` and `defineBrowser({ network: 'public' })`), stacked on vite-hub/vitehub#6503. It is not on `main`.
- This build predates vite-hub/vitehub#6498 (merged), which renamed `setConnectionsRuntime` to `setConnectionsRuntimeConfig`. Apply that rename at the next repin. The app does not use it yet.

`server/forms/submit.ts` keeps `store: false`. vite-hub/vitehub#6390 (Forms store on Postgres) is in the pin, but Forms reads the dialect only from a file in `server/databases/`. This app sets `database.dialect` in `nuxt.config.ts`, so Forms picks SQLite and `vitehub database generate` fails with `DATABASE_INVALID_CONTRIBUTION_TARGET`.

## Refresh

1. Pick a commit of `main` that pkg.pr.new has built.
2. Replace the old sha in `package.json`, `pnpm-workspace.yaml`, and this file, then run `pnpm install`.

When the packages are released, pin the npm version and delete this file.
