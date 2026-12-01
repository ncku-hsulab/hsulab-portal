-- D12 (2026-12-01 review): the machine owner Connect reports with `machine.services_changed`, and a
-- tombstone instead of deleting the policy on `machine.removed`. Additive.
ALTER TABLE "ConnectMachinePolicy" ADD COLUMN "ownerUserId" UUID,
ADD COLUMN "removedAt" TIMESTAMP(3);

-- P1 `users[].passkeyKeyIds` is derived from the stored COSE key: a change to it bumps the
-- generation too (Portal never rewrites it today; this keeps the list honest if it ever does).
DROP TRIGGER "connect_directory_passkey" ON "PasskeyCredential";
CREATE TRIGGER "connect_directory_passkey" AFTER INSERT OR DELETE OR UPDATE OF "userId", "publicKey" ON "PasskeyCredential"
  FOR EACH STATEMENT EXECUTE FUNCTION "connect_directory_bump"();
