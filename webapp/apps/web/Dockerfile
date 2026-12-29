# syntax=docker/dockerfile:1
# Built from the workspace root: docker build --file apps/web/Dockerfile .
#
# Two final targets share every stage but the blog's source:
#   runtime      (default) the blog from content/blog (CI, local builds)
#   runtime-cms  production: the blog from the hush CMS, read during the build
# The build stages run on glibc (Debian, and the Playwright image for the CMS
# blog so Chromium can render covers); the runtime image stays Alpine.
FROM oven/bun:1.4.4 AS dependencies

WORKDIR /app
# A frozen install checks the lockfile against every workspace, so copy each
# workspace manifest (COPY --parents keeps their paths). Installs stay cached
# until a manifest changes.
COPY --parents package.json bun.lock apps/*/package.json packages/*/package.json ./
RUN bun install --frozen-lockfile --filter @clemii/web
COPY packages/article ./packages/article
COPY packages/transcript ./packages/transcript

FROM dependencies AS source

WORKDIR /app/apps/web
COPY apps/web/index.html apps/web/vite.config.ts apps/web/tsconfig*.json ./
COPY apps/web/messages ./messages
COPY apps/web/project.inlang ./project.inlang
COPY apps/web/public ./public
COPY apps/web/server ./server
COPY apps/web/shared ./shared
COPY apps/web/src ./src
COPY apps/web/scripts/generate-site-files.ts apps/web/scripts/prerender.ts ./scripts/
COPY apps/web/scripts/prerender ./scripts/prerender
COPY apps/web/scripts/blog ./scripts/blog
COPY apps/web/content ./content

FROM source AS build
RUN bun run build

# Covers are rendered with Chromium. The official Playwright image ships it, so
# no build downloads a browser: Coolify's forced builds (how the CMS gets the
# site rebuilt on an unchanged commit) run without cache, and downloading
# Chromium there hung. The tag must match @playwright/test
# (scripts/blog/playwright-image.test.ts).
FROM mcr.microsoft.com/playwright:v1.62.1-noble AS build-cms
COPY --from=source /usr/local/bin/bun /usr/local/bin/bunx /usr/local/bin/
COPY --from=source /app /app
WORKDIR /app/apps/web
# The CMS's public address, so the build works on any builder (the CMS runs as
# its own service and publishes no host port). ADD re-fetches this URL on every
# build and keeps the next step's cache only while the site revision is unchanged.
# Until Coolify passes the CLEMII_ names, the HUSH_ ones stand in (docs/reference/former-name.md).
ARG HUSH_CMS_URL=https://cms.clemii.com
ARG CLEMII_CMS_URL=${HUSH_CMS_URL}
ADD ${CLEMII_CMS_URL}/v1/site/revision /tmp/cms-revision
# The read-only token arrives as a build secret and never enters a layer.
# The script requires one of the two (scripts/blog/pull-cms.ts).
RUN --mount=type=secret,id=CLEMII_CMS_TOKEN,env=CLEMII_CMS_TOKEN,required=false \
    --mount=type=secret,id=HUSH_CMS_TOKEN,env=HUSH_CMS_TOKEN,required=false \
    CLEMII_CMS_URL="$CLEMII_CMS_URL" bun scripts/blog/pull-cms.ts /tmp/cms-content \
    && CLEMII_BLOG_CONTENT_DIR=/tmp/cms-content bun run build

FROM oven/bun:1.4.4-alpine AS runtime-base

# The data directory keeps its HUSH_ name until Coolify sets the CLEMII_ names: an image default under
# the new name would win over an old-name setting there (docs/reference/former-name.md).
WORKDIR /app
ENV NODE_ENV=production \
    PORT=3000 \
    HUSH_DATA_DIR=/app/data

# Every workspace manifest, as in the dependencies stage.
COPY --parents package.json bun.lock apps/*/package.json packages/*/package.json ./
RUN bun install --frozen-lockfile --production --filter @clemii/web
COPY packages/article ./packages/article
COPY packages/transcript ./packages/transcript
WORKDIR /app/apps/web
COPY apps/web/server ./server
COPY apps/web/shared ./shared
COPY apps/web/scripts/healthcheck.ts ./scripts/healthcheck.ts
RUN mkdir -p /app/data && chown -R bun:bun /app

EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD ["bun", "scripts/healthcheck.ts"]
CMD ["sh", "-c", "if [ -n \"${DATABASE_URL:-}\" ]; then bun run db:migrate; fi; exec bun server/index.ts"]

FROM runtime-base AS runtime-cms
COPY --from=build-cms /app/apps/web/dist ./dist
COPY --from=build-cms /app/apps/web/dist-pages ./dist-pages
COPY --from=build-cms /app/apps/web/shared/blog-posts.generated.ts /app/apps/web/shared/blog-redirects.generated.ts ./shared/
USER bun

FROM runtime-base AS runtime
COPY --from=build /app/apps/web/dist ./dist
COPY --from=build /app/apps/web/dist-pages ./dist-pages
COPY --from=build /app/apps/web/shared/blog-posts.generated.ts /app/apps/web/shared/blog-redirects.generated.ts ./shared/
USER bun
