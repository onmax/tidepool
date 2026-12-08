# ViteHub pins

The app installs every `vite-hub` and `@vite-hub/*` package from one pkg.pr.new build of vite-hub/vitehub `main`. `package.json` pins the direct dependencies, and the `overrides` in `pnpm-workspace.yaml` pin the packages that ViteHub installs for itself.

- Pinned commit: `61e30f0` (`@61e30f0`), `main` of vite-hub/vitehub.

Every PR that the app needs is merged. One PR is still open: vite-hub/vitehub#6390 (Forms store on Postgres). Until it lands, `server/forms/submit.ts` keeps `store: false`.

## Refresh

1. Pick a commit of `main` that pkg.pr.new has built.
2. Replace the old sha in `package.json`, `pnpm-workspace.yaml`, and this file, then run `pnpm install`.

When the packages are released, pin the npm version and delete this file.
