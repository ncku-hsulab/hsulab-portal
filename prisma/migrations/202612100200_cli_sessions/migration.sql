-- CLI sessions as one resource (2026-12-09 approved decision 2). Every CLI sign-in gets a row with
-- its scope (FULL: `hsulab login`, CONNECT: the `connect` scope, which can only be lowered), the
-- enrolled machine it named (a label, optional) and the device label. Existing CLI sessions are
-- backfilled as FULL: every sign-in before this change had the full scope. Their grant is unknown
-- (it lives in the encrypted OAuth binding), so their grantId stays NULL and revoking one ends its
-- central session, which ends its tokens too.

-- CreateEnum
CREATE TYPE "CliScope" AS ENUM ('FULL', 'CONNECT');

-- CreateTable
CREATE TABLE "CliSession" (
    "id" UUID NOT NULL,
    "sessionId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "grantId" TEXT,
    "scope" "CliScope" NOT NULL DEFAULT 'FULL',
    "machineId" UUID,
    "deviceLabel" VARCHAR(120),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastUsedAt" TIMESTAMP(3),

    CONSTRAINT "CliSession_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CliSession_sessionId_key" ON "CliSession"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "CliSession_grantId_key" ON "CliSession"("grantId");

-- CreateIndex
CREATE INDEX "CliSession_userId_idx" ON "CliSession"("userId");

-- AddForeignKey
ALTER TABLE "CliSession" ADD CONSTRAINT "CliSession_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CliSession" ADD CONSTRAINT "CliSession_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: sessions the CLI created (its user agent is the label cliSessionLabel writes).
INSERT INTO "CliSession" ("id", "sessionId", "userId", "scope", "deviceLabel", "createdAt")
SELECT gen_random_uuid(),
       s."id",
       s."userId",
       'FULL',
       left(NULLIF(regexp_replace(s."userAgent", '^HsuLab CLI \((.*)\)$', '\1'), s."userAgent"), 120),
       s."createdAt"
FROM "Session" s
WHERE s."userAgent" LIKE 'HsuLab CLI%'
ON CONFLICT ("sessionId") DO NOTHING;
