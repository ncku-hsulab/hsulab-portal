-- The public key of a chain root Passkey that its owner removed (Connect PROTOCOL.md 12.34). While that key is
-- revoked for signing, the directory keeps listing its ID in `passkeyKeyIds`, so the chain stays bound to the member.

ALTER TABLE "ConnectChainRoot" ADD COLUMN "retiredPublicKey" BYTEA;

-- The snapshot gains a rule: bump the generation so Connect takes the new content (AGENTS: contract change).
UPDATE "ConnectDirectoryState" SET "generation" = "generation" + 1 WHERE "id" = 1;
