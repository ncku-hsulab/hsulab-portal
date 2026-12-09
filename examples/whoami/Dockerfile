# syntax=docker/dockerfile:1
# Build from examples/: docker build -f examples/whoami/Dockerfile -t hsulab-whoami examples
FROM node:24.20.0-alpine@sha256:e67514e5d0f6c46656005e1b693b2ec9d52e80b641307de684d4a015ba7a4eaf
WORKDIR /app
COPY --chown=root:root gateway-identity/verify-node.mjs ./gateway-identity/verify-node.mjs
COPY --chown=root:root whoami/server.ts whoami/page.ts whoami/verify.ts ./whoami/
ENV NODE_ENV=production PORT=8080
USER 65532:65532
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "whoami/server.ts"]
