-- HsuLab Connect bridge (S2): the bridge credential, Portal's Connect signing keys, the directory
-- stream generation and its triggers, notify idempotency, bridge rate windows, forwarded push
-- actions, and the nullable machine upstream columns on AppRoute (used from S2R on).

-- CreateEnum
CREATE TYPE "MachineRouteMode" AS ENUM ('AUTO', 'DIRECT', 'TUNNEL');

-- CreateEnum
CREATE TYPE "ConnectKeyPurpose" AS ENUM ('STREAM', 'TOKEN');

-- AlterTable
ALTER TABLE "AppRoute" ADD COLUMN     "machineId" UUID,
ADD COLUMN     "machineMode" "MachineRouteMode",
ADD COLUMN     "machineService" VARCHAR(40);

-- CreateTable
CREATE TABLE "BridgeCredential" (
    "id" UUID NOT NULL,
    "tokenHash" VARCHAR(64) NOT NULL,
    "prefix" VARCHAR(16) NOT NULL,
    "scopes" TEXT[],
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "lastUsedAt" TIMESTAMP(3),
    "pollHolder" VARCHAR(64),
    "pollUntil" TIMESTAMP(3),

    CONSTRAINT "BridgeCredential_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectSigningKey" (
    "kid" VARCHAR(80) NOT NULL,
    "purpose" "ConnectKeyPurpose" NOT NULL,
    "publicJwk" JSONB NOT NULL,
    "sealed" TEXT NOT NULL,
    "sealedFor" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "ConnectSigningKey_pkey" PRIMARY KEY ("kid")
);

-- CreateTable
CREATE TABLE "ConnectDirectoryState" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "generation" BIGINT NOT NULL DEFAULT 0,
    "revokedCutoff" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectDirectoryState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectNotifyEvent" (
    "id" VARCHAR(200) NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectNotifyEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ConnectBridgeRate" (
    "key" VARCHAR(40) NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL,
    "count" INTEGER NOT NULL,

    CONSTRAINT "ConnectBridgeRate_pkey" PRIMARY KEY ("key")
);

-- CreateTable
CREATE TABLE "NotificationForward" (
    "id" UUID NOT NULL,
    "notificationId" UUID NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "url" VARCHAR(300) NOT NULL,
    "sealed" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "NotificationForward_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "BridgeCredential_tokenHash_key" ON "BridgeCredential"("tokenHash");

-- CreateIndex
CREATE INDEX "ConnectSigningKey_purpose_retiredAt_createdAt_idx" ON "ConnectSigningKey"("purpose", "retiredAt", "createdAt");

-- CreateIndex
CREATE INDEX "ConnectNotifyEvent_receivedAt_idx" ON "ConnectNotifyEvent"("receivedAt");

-- CreateIndex
CREATE INDEX "NotificationForward_expiresAt_idx" ON "NotificationForward"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "NotificationForward_notificationId_action_key" ON "NotificationForward"("notificationId", "action");

-- AddForeignKey
ALTER TABLE "NotificationForward" ADD CONSTRAINT "NotificationForward_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "Notification"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- A machine upstream is all three columns or none.
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_machine_upstream_check" CHECK (
  ("machineId" IS NULL) = ("machineService" IS NULL) AND ("machineId" IS NULL) = ("machineMode" IS NULL)
);

-- Directory stream generation (P1). Every change to what the projection reads bumps it, in the
-- transaction that made the change, like the gateway access state.
INSERT INTO "ConnectDirectoryState" ("id", "generation", "revokedCutoff") VALUES (1, 0, CURRENT_TIMESTAMP);

CREATE FUNCTION "connect_directory_bump"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "ConnectDirectoryState" SET "generation" = "generation" + 1 WHERE "id" = 1;
  RETURN NULL;
END;
$$;

-- users[] and roles[]
CREATE TRIGGER "connect_directory_user_insert" AFTER INSERT ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_directory_bump"();
CREATE TRIGGER "connect_directory_user" AFTER UPDATE OF "status", "username", "email", "displayName", "mfaRecoveryRequired" OR DELETE ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_directory_bump"();
CREATE TRIGGER "connect_directory_user_role" AFTER INSERT OR UPDATE OR DELETE ON "UserRole"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_directory_bump"();
CREATE TRIGGER "connect_directory_role" AFTER INSERT OR UPDATE OF "key", "label" OR DELETE ON "Role"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_directory_bump"();

-- revokedSessions[]: only rows that are or were revoked, so ordinary sign-ins never bump it.
CREATE TRIGGER "connect_directory_session_update" AFTER UPDATE OF "revokedAt", "expiresAt" ON "Session"
  FOR EACH ROW WHEN (
    OLD."revokedAt" IS DISTINCT FROM NEW."revokedAt"
    OR (NEW."revokedAt" IS NOT NULL AND OLD."expiresAt" IS DISTINCT FROM NEW."expiresAt")
  ) EXECUTE FUNCTION "connect_directory_bump"();
CREATE TRIGGER "connect_directory_session_delete" AFTER DELETE ON "Session"
  FOR EACH ROW WHEN (OLD."revokedAt" IS NOT NULL) EXECUTE FUNCTION "connect_directory_bump"();

-- machineRoutes[]: rows attached to a machine before or after the change, so a detach or a
-- delete (the old row) shows up as removed. Lease renewals (leaseExpiresAt, lastSeenAt) do not.
CREATE TRIGGER "connect_directory_route_insert" AFTER INSERT ON "AppRoute"
  FOR EACH ROW WHEN (NEW."machineId" IS NOT NULL) EXECUTE FUNCTION "connect_directory_bump"();
CREATE TRIGGER "connect_directory_route_update" AFTER UPDATE ON "AppRoute"
  FOR EACH ROW WHEN (
    (OLD."machineId" IS NOT NULL OR NEW."machineId" IS NOT NULL)
    AND (OLD."machineId", OLD."machineService", OLD."machineMode", OLD."hostnameLabel", OLD."ingress", OLD."enabled", OLD."leaseKind", OLD."revision")
      IS DISTINCT FROM (NEW."machineId", NEW."machineService", NEW."machineMode", NEW."hostnameLabel", NEW."ingress", NEW."enabled", NEW."leaseKind", NEW."revision")
  ) EXECUTE FUNCTION "connect_directory_bump"();
CREATE TRIGGER "connect_directory_route_delete" AFTER DELETE ON "AppRoute"
  FOR EACH ROW WHEN (OLD."machineId" IS NOT NULL) EXECUTE FUNCTION "connect_directory_bump"();

-- keyId: the stream signing key named in the content.
CREATE TRIGGER "connect_directory_stream_key_insert" AFTER INSERT ON "ConnectSigningKey"
  FOR EACH ROW WHEN (NEW."purpose" = 'STREAM') EXECUTE FUNCTION "connect_directory_bump"();
CREATE TRIGGER "connect_directory_stream_key_update" AFTER UPDATE ON "ConnectSigningKey"
  FOR EACH ROW WHEN (OLD."purpose" = 'STREAM' OR NEW."purpose" = 'STREAM') EXECUTE FUNCTION "connect_directory_bump"();
CREATE TRIGGER "connect_directory_stream_key_delete" AFTER DELETE ON "ConnectSigningKey"
  FOR EACH ROW WHEN (OLD."purpose" = 'STREAM') EXECUTE FUNCTION "connect_directory_bump"();
