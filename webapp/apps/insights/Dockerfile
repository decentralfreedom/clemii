# syntax=docker/dockerfile:1
# Built from the workspace root: docker build --file apps/insights/Dockerfile .
# The page is built in the first stage; the runtime holds the server and the
# built page only.
FROM oven/bun:1.4.4-alpine AS page

WORKDIR /app
# A frozen install checks the lockfile against every workspace, so copy each
# workspace manifest (COPY --parents keeps their paths).
COPY --parents package.json bun.lock apps/*/package.json packages/*/package.json ./
RUN bun install --frozen-lockfile --filter @clemii/insights
COPY packages/links ./packages/links
COPY packages/theme ./packages/theme
WORKDIR /app/apps/insights
COPY apps/insights/index.html apps/insights/vite.config.ts apps/insights/tsconfig*.json ./
COPY apps/insights/server ./server
COPY apps/insights/src ./src
RUN bunx vite build

FROM oven/bun:1.4.4-alpine AS runtime

WORKDIR /app
ENV NODE_ENV=production \
    PORT=3200
COPY --parents package.json bun.lock apps/*/package.json packages/*/package.json ./
RUN bun install --frozen-lockfile --production --filter @clemii/insights
COPY packages/links ./packages/links
WORKDIR /app/apps/insights
COPY apps/insights/server ./server
COPY --from=page /app/apps/insights/dist ./dist
RUN chown -R bun:bun /app
USER bun

EXPOSE 3200
HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=5 \
  CMD ["bun", "-e", "fetch('http://127.0.0.1:3200/health/ready').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
CMD ["bun", "server/index.ts"]
