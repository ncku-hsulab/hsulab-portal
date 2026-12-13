# syntax=docker/dockerfile:1
FROM oven/bun:1.4.4@sha256:1d22548f177f4ff38e0c15baa3c2c46c6c2060ba2d1bc573bb4720b407548f1d AS bun
FROM node:24.20.0-bookworm-slim@sha256:ba849c60be29959425b8734d57b8b4b7d56f98edd9504c9af091d5281095a71e AS dependencies
RUN apt-get update && apt-get install -y --no-install-recommends openssl && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock .npmrc ./
COPY apps/dashboard/package.json ./apps/dashboard/package.json
# @ncku-hsulab/ui is on GitHub Packages: the token is a BuildKit secret (never an ARG or ENV),
# so it is in no layer: `docker build --secret id=node_auth_token,env=NODE_AUTH_TOKEN .`
# --ignore-scripts: no dependency's install script runs while the token is mounted. None is needed:
# Prisma fetches its engines when `prisma generate` runs below, esbuild and workerd ship their
# binaries as platform packages, and the rest (vue-demi, validate-with-xmllint) are optional checks.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    --mount=type=secret,id=node_auth_token,env=NODE_AUTH_TOKEN \
    bun install --frozen-lockfile --ignore-scripts

# The web terminal's WASM client (hsulab-connect PROTOCOL.md 12.8), from the hsulab-connect-protocol
# version pinned in apps/dashboard/webterm.version. Its SHA-384 goes into the page (webterm-assets.ts).
FROM golang:1.27.5-bookworm@sha256:d4287285014a0f2664e06158c254c19ac707abbdc2120e66cf6a5b6b6d29ed8f AS webterm
WORKDIR /src/apps/dashboard
COPY apps/dashboard/webterm.version ./
COPY apps/dashboard/scripts/webterm.sh ./scripts/
RUN --mount=type=cache,target=/go/pkg/mod scripts/webterm.sh

FROM dependencies AS build
COPY . .
COPY --from=webterm /src/apps/dashboard/public/webterm ./apps/dashboard/public/webterm
ARG VITE_OIDC_ISSUER_ORIGIN=https://portal.hsulab.net
ARG VITE_SAML_ISSUER_ORIGIN=https://portal.hsulab.net
ENV VITE_CONNECT2=1
# The release tag, shown in the dashboard's account menu (empty for local builds).
ARG PORTAL_VERSION
ENV VITE_PORTAL_VERSION=$PORTAL_VERSION
RUN bun run db:generate && bun run build

FROM node:24.20.0-bookworm-slim@sha256:ba849c60be29959425b8734d57b8b4b7d56f98edd9504c9af091d5281095a71e AS api
RUN apt-get update && apt-get install -y --no-install-recommends libxml2-utils openssl && rm -rf /var/lib/apt/lists/*
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
# The release tag: the gateway agent reports it and GET /api/v1/version answers it.
ARG PORTAL_VERSION
ENV NODE_ENV=production HOST=0.0.0.0 PORTAL_VERSION=$PORTAL_VERSION
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/apps/api ./apps/api
COPY --from=build --chown=node:node /app/packages ./packages
COPY --from=build --chown=node:node /app/prisma ./prisma
COPY --from=build --chown=node:node /app/package.json /app/prisma.config.ts ./
USER node
EXPOSE 3001 3002 3003
HEALTHCHECK --interval=10s --timeout=5s --start-period=30s CMD node -e 'fetch("http://127.0.0.1:3001/health").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))'
CMD ["bun", "run", "start:api"]

# Non-root nginx (uid 101): pid and temp files in /tmp, so the root filesystem can be read-only.
# It still listens on 80 (deploy/dashboard.conf): pods allow unprivileged low ports (containerd 2).
FROM nginxinc/nginx-unprivileged:1.28-alpine@sha256:7377697a821c131a924a7105fafbe7414db4e9fcc77a6f08f776f33f141ec3f8 AS dashboard
COPY --from=build /app/apps/dashboard/dist /usr/share/nginx/html
COPY deploy/dashboard.conf /etc/nginx/conf.d/default.conf
HEALTHCHECK --interval=10s --timeout=5s CMD wget -qO- http://127.0.0.1/healthz || exit 1
