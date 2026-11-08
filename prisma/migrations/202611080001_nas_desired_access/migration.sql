ALTER TABLE "User" ADD COLUMN "nasTier" "NasTier";
ALTER TABLE "User" ADD COLUMN "nasAccessUpdatedAt" TIMESTAMP(3);

-- Preserve confirmed assignments. Legacy uncertain operations require administrator review.
UPDATE "User" AS u
SET "nasTier" = CASE WHEN a.status = 'ACTIVE' THEN a.tier ELSE NULL END,
    "nasAccessUpdatedAt" = CURRENT_TIMESTAMP
FROM "NasAccount" AS a
WHERE a."userId" = u.id AND a.status IN ('ACTIVE', 'DISABLED');
