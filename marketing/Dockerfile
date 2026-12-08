# syntax=docker/dockerfile:1.6
#
# Marketing site (ma3ady.com) — Next.js standalone server.
#
# Build context is the REPO ROOT (see deployment*.yaml `context: .`) so the
# install is pinned by the workspace pnpm-lock.yaml. Previously the context was
# `marketing/`, where no lockfile exists, and `--frozen-lockfile=false` resolved
# every dependency fresh from semver ranges at build time.
# marketing/Dockerfile.dockerignore limits what the root context sends.
#
# Node 26 images no longer bundle corepack, so pnpm is installed pinned via npm.

ARG NODE_IMAGE=node:26.14.0-alpine3.25@sha256:454d0b047f8c94058fee4e5c4c05c6ff84eb61989321c334cbb6f343f295a9eb

FROM ${NODE_IMAGE} AS builder
WORKDIR /app
RUN npm install -g pnpm@11.1.1
ENV NEXT_TELEMETRY_DISABLED=1

# Workspace manifests first for layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY marketing/package.json ./marketing/package.json
RUN pnpm install --frozen-lockfile --filter @ma3ady/marketing

COPY marketing ./marketing

# NEXT_PUBLIC_WEB_APP_HOST gets inlined by `next build` into the static
# HTML for the home pages, so the demo CTA points at the right host per
# environment (app.ma3ady.com on prod, preview-app.ma3ady.com on preview).
# Without an override, defaults to prod — the manifest's `buildArgs:`
# block supplies the preview value.
ARG NEXT_PUBLIC_WEB_APP_HOST=app.ma3ady.com
ENV NEXT_PUBLIC_WEB_APP_HOST=$NEXT_PUBLIC_WEB_APP_HOST
RUN pnpm --filter @ma3ady/marketing exec next build

FROM ${NODE_IMAGE} AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0
EXPOSE 8080

RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 --ingroup nodejs nextjs

# Standalone output only. In a workspace the server lands under marketing/.
# Files are root-owned and read-only for the runtime user; the only writable
# paths are the emptyDir mounts (/tmp, /app/marketing/.next/cache) from the
# deployment manifest.
COPY --from=builder /app/marketing/.next/standalone ./
COPY --from=builder /app/marketing/.next/static ./marketing/.next/static
COPY --from=builder /app/marketing/public ./marketing/public

USER 1001:1001
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ > /dev/null || exit 1
CMD ["node", "marketing/server.js"]
