-- Gateway identity signing keys (X-HsuLab-Identity). Additive: one table, two triggers.
-- CreateTable
CREATE TABLE "GatewayIdentityKey" (
    "kid" VARCHAR(64) NOT NULL,
    "publicJwk" JSONB NOT NULL,
    "sealed" TEXT NOT NULL,
    "sealedFor" VARCHAR(64) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "retiredAt" TIMESTAMP(3),

    CONSTRAINT "GatewayIdentityKey_pkey" PRIMARY KEY ("kid")
);

-- CreateIndex
CREATE INDEX "GatewayIdentityKey_retiredAt_createdAt_idx" ON "GatewayIdentityKey"("retiredAt", "createdAt");

-- A new or retired key reaches the agents with the next access state.
CREATE TRIGGER "gateway_auth_identity_key" AFTER INSERT OR UPDATE OR DELETE ON "GatewayIdentityKey"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
-- Display names are part of the signed identity.
CREATE TRIGGER "gateway_auth_user_profile" AFTER UPDATE OF "displayName" ON "User"
  FOR EACH STATEMENT EXECUTE FUNCTION "gateway_auth_bump"();
