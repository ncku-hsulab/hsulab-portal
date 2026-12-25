-- hsulab:requires-downtime: the running release upserts on "keyId" alone, which needs the constraint dropped here.
--
-- A device-key revocation belongs to the member whose chain it names (Connect PROTOCOL.md 12.35, rule 5). With one row
-- per key, whoever revoked a key first kept its owner from revoking it. Every stored row already names its member, so
-- the rows stay as they are. The next full send from Connect brings the ones that were refused.

ALTER TABLE "ConnectKeyRevocation" DROP CONSTRAINT "ConnectKeyRevocation_pkey";
ALTER TABLE "ConnectKeyRevocation" ADD CONSTRAINT "ConnectKeyRevocation_pkey" PRIMARY KEY ("userId", "keyId");
-- The primary key starts with "userId".
DROP INDEX "ConnectKeyRevocation_userId_idx";

-- The guard's rule is the same, now per member and key: a position only moves down, and no row is removed or renamed.
CREATE OR REPLACE FUNCTION "connect_key_revocation_guard"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'TRUNCATE' THEN
    RAISE EXCEPTION 'ConnectKeyRevocation is kept (% refused)', TG_OP;
  END IF;
  IF (NEW."userId", NEW."keyId") <> (OLD."userId", OLD."keyId") OR NEW."chainSeq" > OLD."chainSeq" THEN
    RAISE EXCEPTION 'ConnectKeyRevocation position only moves down for the same member and key';
  END IF;
  RETURN NEW;
END;
$$;
