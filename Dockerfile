# The node host: one server process runs the app, the Queue workers, the Schedules and the
# firehose Daemon. Run exactly one replica: the Daemon Lease allows one holder.
FROM node:24-slim AS build
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN pnpm install --frozen-lockfile
COPY . .
RUN DEPLOY_HOST=node pnpm build

FROM node:24-slim
# Chromium for the `capture` Browser Definition, and fonts so that pages render text.
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium fonts-liberation fonts-noto-color-emoji fonts-noto-cjk ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/.output ./.output
# The Blob fs store writes to /app/.vitehub/data/blob. Mount a volume there.
RUN mkdir -p .vitehub/data && chown -R node:node .vitehub
USER node
# Docker's default seccomp profile blocks the Chromium sandbox for a non-root user, so the
# container and its non-root user are the boundary.
ENV NODE_ENV=production PORT=3000 BROWSER_EXECUTABLE_PATH=/usr/bin/chromium BROWSER_SANDBOX=false
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
