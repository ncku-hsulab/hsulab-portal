# syntax=docker/dockerfile:1
FROM oven/bun:1.3.14 AS sdk
WORKDIR /app
COPY package.json bun.lock ./
COPY apps/dashboard/package.json ./apps/dashboard/package.json
RUN --mount=type=cache,target=/root/.bun/install/cache bun install --frozen-lockfile
RUN bun build node_modules/@aws-sdk/client-s3/dist-cjs/index.js --target=node --format=cjs --outfile=/s3.cjs

FROM node:24.20.0-bookworm-slim AS node
FROM postgres@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f
RUN apt-get update && apt-get install -y --no-install-recommends openssh-client openssl ca-certificates util-linux libstdc++6 && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 backup-job && useradd --uid 1000 --gid 1000 --no-create-home --home-dir /tmp backup-job
ENV HOME=/tmp
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=sdk /s3.cjs /app/node_modules/@aws-sdk/client-s3/index.js
RUN printf '{}\n' > /app/package.json
COPY deploy/k8s/export-s3.mjs deploy/k8s/backup-recovery.mjs deploy/k8s/backup-job.sh /backup/
USER 1000:1000
ENTRYPOINT ["bash", "/backup/backup-job.sh"]
