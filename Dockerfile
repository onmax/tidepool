# The node host: one server process runs the app, the Queue workers, the Schedules and the
# firehose Daemon. Run exactly one replica: the Daemon Lease allows one holder.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN pnpm build

# Chromium for the `capture` Browser Definition, in its own container. compose.yaml gives it
# only an internet network, and the app reaches it over CDP at BROWSER_CDP_URL.
FROM node:24-slim AS browser
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji fonts-noto-cjk ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /opt/browser
COPY --from=build /app/node_modules ./node_modules
COPY docker/sidecar.mjs ./
USER node
EXPOSE 9222
CMD ["node", "sidecar.mjs"]

FROM node:24-slim AS app
WORKDIR /app
COPY --from=build /app/.output ./.output
# The Blob fs store writes to /app/.vitehub/data/blob. Mount a volume there.
RUN mkdir -p .vitehub/data && chown -R node:node .vitehub
USER node
ENV NODE_ENV=production PORT=3000
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
