# syntax=docker/dockerfile:1.6
#
# Web image for app.ma3ady.com — Expo Router web export, served by nginx.
# Build context MUST be the repo root (not `web/`) because `pnpm expo export`
# needs `app/`, `src/`, `assets/`, and the root `package.json` / `app.json`.

FROM node:26-alpine AS builder
WORKDIR /app
RUN npm install -g pnpm@11.1.1 --no-audit --no-fund

# Workspace manifests first for layer caching.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY marketing/package.json ./marketing/package.json

# Lock-aware install; we don't need to install marketing's deps here
# but the workspace root install also resolves the child manifests.
RUN pnpm install --frozen-lockfile --filter ma3ady...

# Source.
COPY app ./app
COPY src ./src
COPY assets ./assets
COPY app.json babel.config.js metro.config.js tsconfig.json ./
COPY eslint.config.js eslint-rules ./

# Web-only env baked into the static bundle. Both vars MUST be provided at
# build time (the deployment manifest forwards them from k8s secrets).
ARG EXPO_PUBLIC_SUPABASE_URL
ARG EXPO_PUBLIC_SUPABASE_ANON_KEY
ENV EXPO_PUBLIC_SUPABASE_URL=$EXPO_PUBLIC_SUPABASE_URL
ENV EXPO_PUBLIC_SUPABASE_ANON_KEY=$EXPO_PUBLIC_SUPABASE_ANON_KEY

RUN pnpm expo export --platform web --output-dir dist

# Apple Universal Links require the real Team ID in `appIDs`. The committed
# `apple-app-site-association` file holds a `REPLACE_TEAM_ID` placeholder so
# the repo stays public-safe; the prod/preview deployment manifests inject
# the secret via this build-arg and we substitute it once at image build.
# (Done here, not in the runtime stage, which runs as an unprivileged user.)
ARG IOS_TEAM_ID=REPLACE_TEAM_ID
COPY web/public/.well-known ./dist/.well-known
RUN if [ "$IOS_TEAM_ID" != "REPLACE_TEAM_ID" ]; then \
      sed -i "s/REPLACE_TEAM_ID/${IOS_TEAM_ID}/g" dist/.well-known/apple-app-site-association ; \
    else \
      echo "WARN: IOS_TEAM_ID build-arg not set — Apple Universal Links will not validate." ; \
    fi

# nginx 1.30.6, unprivileged variant: runs as uid 101, listens on 8080 and keeps
# its pid/temp files under /tmp, so the pod can run non-root on a read-only root
# filesystem. Pinned by digest; Dependabot `docker` proposes updates.
FROM nginxinc/nginx-unprivileged:1.30-alpine@sha256:f5116ed4606f3eb015dd4a8e28cb9b351476dc0ad4bc6e9f93b19cec130cdf03 AS runner

COPY web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=3s --retries=3 \
  CMD wget -qO- http://127.0.0.1:8080/ > /dev/null || exit 1
