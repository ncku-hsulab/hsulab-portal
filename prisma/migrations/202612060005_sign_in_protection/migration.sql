-- Sign-in protection: progressive blocks for addresses and accounts, and trusted networks.
CREATE TYPE "SignInBlockKind" AS ENUM ('IP', 'ACCOUNT');

CREATE TABLE "SignInBlock" (
    "id" UUID NOT NULL,
    "kind" "SignInBlockKind" NOT NULL,
    "subject" VARCHAR(320) NOT NULL,
    "reason" VARCHAR(64) NOT NULL,
    "level" INTEGER NOT NULL,
    "hits" INTEGER NOT NULL DEFAULT 0,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "clearedAt" TIMESTAMP(3),
    "clearedById" UUID,

    CONSTRAINT "SignInBlock_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "SignInBlock_kind_subject_expiresAt_idx" ON "SignInBlock"("kind", "subject", "expiresAt");
CREATE INDEX "SignInBlock_expiresAt_idx" ON "SignInBlock"("expiresAt");

CREATE TABLE "TrustedNetwork" (
    "id" UUID NOT NULL,
    "cidr" VARCHAR(64) NOT NULL,
    "label" VARCHAR(80) NOT NULL,
    "createdById" UUID,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrustedNetwork_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "TrustedNetwork_cidr_key" ON "TrustedNetwork"("cidr");

-- The approved defaults: lab LAN, campus, cluster pods. VPN ranges are added on the page.
INSERT INTO "TrustedNetwork" ("id", "cidr", "label") VALUES
    (gen_random_uuid(), '10.70.0.0/16', '實驗室區網'),
    (gen_random_uuid(), '140.116.0.0/16', '成大校園網路'),
    (gen_random_uuid(), '10.42.0.0/16', '叢集 Pod');
