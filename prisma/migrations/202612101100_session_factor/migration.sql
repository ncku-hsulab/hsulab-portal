-- Strong session (2026-12-09): every session records the factor that verified it. Sessions that
-- existed before are classified from their sign-in method; an OAuth sign-in is weak until its
-- provider account is known to have two-factor sign-in on (no compatibility handling: the owner's
-- decision is that the classification follows the rule from now on).
CREATE TYPE "SignInFactor" AS ENUM ('PASSKEY', 'TOTP', 'OAUTH_2FA', 'OAUTH', 'EMAIL', 'RECOVERY', 'DEVICE', 'AUTOMATION_KEY');

ALTER TABLE "Session" ADD COLUMN "factor" "SignInFactor" NOT NULL DEFAULT 'EMAIL';

UPDATE "Session" SET "factor" = CASE "authMethod"
  WHEN 'PASSKEY' THEN 'PASSKEY'::"SignInFactor"
  WHEN 'DEVICE' THEN 'DEVICE'::"SignInFactor"
  WHEN 'AUTOMATION_KEY' THEN 'AUTOMATION_KEY'::"SignInFactor"
  WHEN 'GITHUB' THEN 'OAUTH'::"SignInFactor"
  WHEN 'DISCORD' THEN 'OAUTH'::"SignInFactor"
  ELSE 'EMAIL'::"SignInFactor"
END;
UPDATE "Session" SET "factor" = 'RECOVERY'::"SignInFactor" WHERE "recoveryOnly";

ALTER TABLE "ExternalIdentity" ADD COLUMN "twoFactor" BOOLEAN NOT NULL DEFAULT false;
