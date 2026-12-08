-- Personal address prefix (個人網址, 2026-12-09). A member's MEMBER routes live under
-- `<label>.<prefix>.<suffix>`; the prefix is stored here instead of being the username, so a
-- member can change it (routes move with it) and a deleted member's prefix stays reserved
-- (userId NULL, DNS records kept). Additive, with a backfill: the prefix of each existing user is
-- the namespace their own MEMBER routes already use (most used, if free), else their username
-- (normalized). Namespaces nobody holds any more are reserved, so no live address moves.
CREATE TYPE "PersonalPrefixDnsState" AS ENUM ('PENDING', 'READY', 'ERROR');

CREATE TABLE "PersonalPrefix" (
    "prefix" VARCHAR(63) NOT NULL,
    "userId" UUID,
    "dnsState" "PersonalPrefixDnsState" NOT NULL DEFAULT 'PENDING',
    "dnsErrorCode" VARCHAR(60),
    "dnsErrorAt" TIMESTAMP(3),
    "dnsReadyAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PersonalPrefix_pkey" PRIMARY KEY ("prefix"),
    CONSTRAINT "PersonalPrefix_prefix_label" CHECK ("prefix" ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$')
);

CREATE UNIQUE INDEX "PersonalPrefix_userId_key" ON "PersonalPrefix"("userId");

ALTER TABLE "PersonalPrefix" ADD CONSTRAINT "PersonalPrefix_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "PersonalPrefixDnsTask" (
    "prefix" VARCHAR(63) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastErrorCode" VARCHAR(60),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonalPrefixDnsTask_pkey" PRIMARY KEY ("prefix")
);

CREATE INDEX "PersonalPrefixDnsTask_nextAttemptAt_idx" ON "PersonalPrefixDnsTask"("nextAttemptAt");

-- Labels no member prefix may take: the reserved hostname labels (gateway-config.ts RESERVED_LABELS)
-- plus the zone names. Mirrors personal-prefix.ts; keep both in step.
CREATE FUNCTION "_personal_prefix_reserved"(candidate TEXT) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE AS $$
    SELECT candidate IN ('admin', 'api', 'auth', 'id', 'identity', 'login', 'portal', 'sso', 'www',
                         'infra', 'int', 'apps')
$$;

-- A prefix someone holds, or a LAB route's label.
CREATE FUNCTION "_personal_prefix_taken"(candidate TEXT) RETURNS BOOLEAN LANGUAGE sql AS $$
    SELECT EXISTS (SELECT 1 FROM "PersonalPrefix" WHERE "prefix" = candidate)
        OR EXISTS (SELECT 1 FROM "AppRoute" WHERE "zone" = 'LAB' AND "hostnameLabel" = candidate)
$$;

-- The default prefix of a username: lowercase, `.` and `_` become `-`, other characters are
-- dropped, dashes trimmed, at most 63 characters; a collision gets -2, -3, and so on.
CREATE FUNCTION "_personal_prefix_default"(username TEXT) RETURNS TEXT LANGUAGE plpgsql AS $$
DECLARE
    base TEXT;
    candidate TEXT;
    n INTEGER := 2;
BEGIN
    base := lower(username);
    base := regexp_replace(base, '[._]', '-', 'g');
    base := regexp_replace(base, '[^a-z0-9-]', '', 'g');
    base := btrim(left(btrim(base, '-'), 63), '-');
    IF base = '' THEN
        base := 'member';
    END IF;
    candidate := base;
    WHILE _personal_prefix_reserved(candidate) OR _personal_prefix_taken(candidate)
        OR EXISTS (SELECT 1 FROM "AppRoute" WHERE "zone" = 'MEMBER' AND "namespace" = candidate) LOOP
        candidate := btrim(left(base, 63 - length(n::text) - 1), '-') || '-' || n::text;
        n := n + 1;
    END LOOP;
    RETURN candidate;
END
$$;

DO $$
DECLARE
    usr RECORD;
    picked TEXT;
BEGIN
    -- 1. A user whose username is the namespace of MEMBER routes keeps that namespace.
    INSERT INTO "PersonalPrefix" ("prefix", "userId", "updatedAt")
    SELECT r."namespace", account."id", CURRENT_TIMESTAMP
    FROM "User" account
    JOIN (SELECT DISTINCT "namespace" FROM "AppRoute" WHERE "zone" = 'MEMBER' AND "namespace" <> '') r
        ON r."namespace" = lower(account."username")
    WHERE NOT _personal_prefix_reserved(r."namespace")
      AND NOT _personal_prefix_taken(r."namespace");

    -- 2. Everyone else: the namespace their own routes use most (if free), else their username.
    FOR usr IN
        SELECT u."id", u."username" FROM "User" u
        WHERE NOT EXISTS (SELECT 1 FROM "PersonalPrefix" p WHERE p."userId" = u."id")
        ORDER BY u."createdAt", u."id"
    LOOP
        SELECT r."namespace" INTO picked
        FROM "AppRoute" r
        JOIN "Application" app ON app."id" = r."applicationId"
        WHERE r."zone" = 'MEMBER' AND r."namespace" <> '' AND app."ownerId" = usr."id"
          AND NOT _personal_prefix_reserved(r."namespace")
          AND NOT _personal_prefix_taken(r."namespace")
        GROUP BY r."namespace"
        ORDER BY count(*) DESC, r."namespace"
        LIMIT 1;
        IF picked IS NULL THEN
            picked := _personal_prefix_default(usr."username");
        END IF;
        INSERT INTO "PersonalPrefix" ("prefix", "userId", "updatedAt")
        VALUES (picked, usr."id", CURRENT_TIMESTAMP);
        picked := NULL;
    END LOOP;

    -- 3. Namespaces nobody holds any more (their user is gone) are reserved.
    INSERT INTO "PersonalPrefix" ("prefix", "userId", "updatedAt")
    SELECT DISTINCT r."namespace", NULL::UUID, CURRENT_TIMESTAMP
    FROM "AppRoute" r
    WHERE r."zone" = 'MEMBER' AND r."namespace" <> ''
    ON CONFLICT DO NOTHING;
END
$$;

DROP FUNCTION "_personal_prefix_default"(TEXT);
DROP FUNCTION "_personal_prefix_taken"(TEXT);
DROP FUNCTION "_personal_prefix_reserved"(TEXT);
