-- Email codes record what they are for and the address they were mailed to (expand only:
-- a new enum and two nullable columns). Codes live ten minutes; rows written before this
-- migration (NULL purpose/email) are simply no longer accepted, so no data step is needed.

-- CreateEnum
CREATE TYPE "EmailCodePurpose" AS ENUM ('SIGN_IN', 'REAUTH');

-- AlterTable
ALTER TABLE "EmailChallenge" ADD COLUMN "purpose" "EmailCodePurpose",
ADD COLUMN "email" TEXT;
