-- Owner-chosen Passkey names and the authenticator model reported at registration.
-- Existing credentials keep working; both columns start empty for them.
ALTER TABLE "PasskeyCredential"
  ADD COLUMN "nickname" VARCHAR(40),
  ADD COLUMN "aaguid" UUID,
  ADD CONSTRAINT "PasskeyCredential_nickname_not_blank"
    CHECK ("nickname" IS NULL OR length(btrim("nickname")) > 0);
