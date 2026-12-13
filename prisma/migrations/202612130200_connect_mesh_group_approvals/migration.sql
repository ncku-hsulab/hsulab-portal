-- A group has one immutable commitment per version, independent of P1.
CREATE TABLE "ConnectMeshGroupApproval" (
    "groupId" UUID NOT NULL,
    "version" BIGINT NOT NULL CHECK ("version" BETWEEN 1 AND 9007199254740991),
    "groupHash" VARCHAR(43) NOT NULL,
    "userId" UUID NOT NULL,
    "rootKeyId" VARCHAR(71) NOT NULL,
    "keyId" VARCHAR(71) NOT NULL,
    "publicKey" TEXT NOT NULL,
    "commitment" JSONB NOT NULL,
    "signature" JSONB NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConnectMeshGroupApproval_pkey" PRIMARY KEY ("groupId", "version"),
    CHECK (("commitment"->>'groupId')::UUID IS NOT DISTINCT FROM "groupId"),
    CHECK (("commitment"->>'version')::BIGINT IS NOT DISTINCT FROM "version"),
    CHECK (("commitment" ? 'prevHash') = ("version" > 1)),
    CHECK ("signature"->>'keyId' IS NOT DISTINCT FROM "keyId")
);

CREATE TRIGGER "connect_mesh_group_approval_immutable"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "ConnectMeshGroupApproval"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_mesh_approval_guard"();
