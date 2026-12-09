# syntax=docker/dockerfile:1
FROM oven/bun:1.4.4@sha256:1d22548f177f4ff38e0c15baa3c2c46c6c2060ba2d1bc573bb4720b407548f1d AS sdk
WORKDIR /app
COPY package.json bun.lock .npmrc ./
COPY apps/dashboard/package.json ./apps/dashboard/package.json
# The lockfile includes @ncku-hsulab/ui (GitHub Packages): the token is a BuildKit secret, in no
# layer, and no install script runs while it is mounted (as in the app Dockerfile). Only the S3
# client is taken from this stage.
RUN --mount=type=cache,target=/root/.bun/install/cache \
    --mount=type=secret,id=node_auth_token,env=NODE_AUTH_TOKEN \
    bun install --frozen-lockfile --ignore-scripts
RUN bun build node_modules/@aws-sdk/client-s3/dist-cjs/index.js --target=node --format=cjs --outfile=/s3.cjs

FROM node:24.20.0-bookworm-slim@sha256:ba849c60be29959425b8734d57b8b4b7d56f98edd9504c9af091d5281095a71e AS node
FROM postgres:17.11@sha256:d74eeac9a635390a49bc21bd49fccd973de707e2a53a76ac49b552b8712ec46f
RUN apt-get update && apt-get install -y --no-install-recommends openssh-client openssl ca-certificates util-linux libstdc++6 && rm -rf /var/lib/apt/lists/* \
    && groupadd --gid 1000 backup-job && useradd --uid 1000 --gid 1000 --no-create-home --home-dir /tmp backup-job
ENV HOME=/tmp
COPY --from=node /usr/local/bin/node /usr/local/bin/node
COPY --from=sdk /s3.cjs /app/node_modules/@aws-sdk/client-s3/index.js
RUN printf '{}\n' > /app/package.json
COPY deploy/k8s/export-s3.mjs deploy/k8s/backup-recovery.mjs deploy/k8s/backup-job.sh /backup/
USER 1000:1000
ENTRYPOINT ["bash", "/backup/backup-job.sh"]
