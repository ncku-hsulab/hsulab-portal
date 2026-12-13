-- A policy version is approved once. This is separate from the live P1
-- directory and must survive removal of an administrator or a Passkey.
CREATE TABLE "ConnectMeshApproval" (
    "machineId" UUID NOT NULL,
    "version" BIGINT NOT NULL CHECK ("version" BETWEEN 1 AND 9007199254740991),
    "policyHash" VARCHAR(43) NOT NULL,
    "userId" UUID NOT NULL,
    "rootKeyId" VARCHAR(71) NOT NULL,
    "keyId" VARCHAR(71) NOT NULL,
    "publicKey" TEXT NOT NULL,
    "commitment" JSONB NOT NULL,
    "signature" JSONB NOT NULL,
    "approvedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ConnectMeshApproval_pkey" PRIMARY KEY ("machineId", "version"),
    CHECK ("commitment"->>'policyHash' IS NOT DISTINCT FROM "policyHash"),
    CHECK ("signature"->>'keyId' IS NOT DISTINCT FROM "keyId")
);

CREATE FUNCTION "connect_mesh_approval_guard"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'ConnectMeshApproval is append-only (% refused)', TG_OP;
END;
$$;

CREATE TRIGGER "connect_mesh_approval_immutable"
  BEFORE UPDATE OR DELETE OR TRUNCATE ON "ConnectMeshApproval"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_mesh_approval_guard"();
