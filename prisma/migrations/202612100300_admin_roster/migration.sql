-- The signed administrator roster (hsulab.admin-roster/1, 2026-12-09 approved). Connect verifies each
-- version and pushes the chain to Portal (scope roster:write); Portal stores the envelopes as received
-- and never changes or deletes one. Once a version exists, administrators come from the latest version
-- (lib/admin-roster.ts), and stored `admin` role rows are ignored.

-- CreateTable
CREATE TABLE "AdminRosterVersion" (
    "version" INTEGER NOT NULL,
    "hash" VARCHAR(64) NOT NULL,
    "envelope" JSONB NOT NULL,
    "issuedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AdminRosterVersion_pkey" PRIMARY KEY ("version")
);

-- CreateIndex
CREATE UNIQUE INDEX "AdminRosterVersion_hash_key" ON "AdminRosterVersion"("hash");

-- The new bridge scope: existing live credentials get it, so Connect can push the chain without a
-- rotation. Revoked credentials stay as they are.
UPDATE "BridgeCredential"
SET "scopes" = array_append("scopes", 'roster:write')
WHERE "revokedAt" IS NULL AND NOT ('roster:write' = ANY("scopes"));

-- The directory snapshot gains `adminRoster` (docs/CONNECT-BRIDGE.md): bump the generation so
-- Connect takes the new content.
UPDATE "ConnectDirectoryState" SET "generation" = "generation" + 1 WHERE "id" = 1;
