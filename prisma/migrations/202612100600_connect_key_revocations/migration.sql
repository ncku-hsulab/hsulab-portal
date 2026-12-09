-- Device-key revocations from HsuLab Connect (protocol v0.9.1), in the signed directory snapshot.
--
-- One row per revoked key. The row keeps the lowest chain position Connect has reported for the key
-- (chainSeq, with its headHash and, when Connect has it, the signed hsulab.key-revocation/1 envelope). A
-- position is never raised and a row is never deleted: a trigger refuses DELETE and TRUNCATE, and an
-- UPDATE that would raise chainSeq or change the user. hsulabd verifies the envelopes itself; Portal
-- serves them as received (unsigned counts as served).

CREATE TABLE "ConnectKeyRevocation" (
    "keyId" VARCHAR(200) NOT NULL,
    "userId" UUID NOT NULL,
    "chainSeq" INTEGER NOT NULL,
    "headHash" VARCHAR(100) NOT NULL,
    "envelope" JSONB,
    "reason" VARCHAR(100),
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ConnectKeyRevocation_pkey" PRIMARY KEY ("keyId"),
    CONSTRAINT "ConnectKeyRevocation_chainSeq_check" CHECK ("chainSeq" >= 1)
);

CREATE INDEX "ConnectKeyRevocation_userId_idx" ON "ConnectKeyRevocation" ("userId");

CREATE FUNCTION "connect_key_revocation_guard"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ConnectKeyRevocation is kept (% refused)', TG_OP;
  END IF;
  IF NEW."chainSeq" > OLD."chainSeq" OR NEW."userId" <> OLD."userId" OR NEW."keyId" <> OLD."keyId" THEN
    RAISE EXCEPTION 'ConnectKeyRevocation position only moves down for the same user and key';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER "connect_key_revocation_only_down"
  BEFORE UPDATE OR DELETE ON "ConnectKeyRevocation"
  FOR EACH ROW EXECUTE FUNCTION "connect_key_revocation_guard"();

CREATE TRIGGER "connect_key_revocation_no_truncate"
  BEFORE TRUNCATE ON "ConnectKeyRevocation"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_key_revocation_guard"();

-- The snapshot gains the field: bump the generation so Connect takes the new content (AGENTS: contract change).
UPDATE "ConnectDirectoryState" SET "generation" = "generation" + 1 WHERE "id" = 1;
