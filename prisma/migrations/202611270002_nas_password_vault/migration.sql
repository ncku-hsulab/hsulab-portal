-- The SMB password encrypted in the owner's browser; only Passkey-PRF-wrapped data keys are stored.
-- CreateTable
CREATE TABLE "NasPasswordVault" (
    "userId" UUID NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NasPasswordVault_pkey" PRIMARY KEY ("userId")
);

-- CreateTable
CREATE TABLE "NasPasswordWrap" (
    "userId" UUID NOT NULL,
    "passkeyId" UUID NOT NULL,
    "prfSalt" BYTEA NOT NULL,
    "wrappedKey" BYTEA NOT NULL,
    "iv" BYTEA NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "NasPasswordWrap_pkey" PRIMARY KEY ("userId","passkeyId")
);

-- CreateIndex
CREATE INDEX "NasPasswordWrap_passkeyId_idx" ON "NasPasswordWrap"("passkeyId");

-- AddForeignKey
ALTER TABLE "NasPasswordVault" ADD CONSTRAINT "NasPasswordVault_userId_fkey" FOREIGN KEY ("userId") REFERENCES "NasAccount"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NasPasswordWrap" ADD CONSTRAINT "NasPasswordWrap_userId_fkey" FOREIGN KEY ("userId") REFERENCES "NasPasswordVault"("userId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "NasPasswordWrap" ADD CONSTRAINT "NasPasswordWrap_passkeyId_fkey" FOREIGN KEY ("passkeyId") REFERENCES "PasskeyCredential"("id") ON DELETE CASCADE ON UPDATE CASCADE;

