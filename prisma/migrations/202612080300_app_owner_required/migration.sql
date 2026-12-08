-- Every app has exactly one owner (2026-12-08): one person or one role. 「無」 is gone; what was
-- ownerless belongs to the admin role, which is what 無 meant. A route's linked sign-in app is
-- part of the route's entry, so the two should share the owner.
--
-- Filling in an owner that is missing is not a transfer, so a linked pair is brought together
-- first: a missing owner takes its partner's. Only then does the admin role take what is still
-- ownerless. A linked pair whose two owners both exist and differ is never changed here (that
-- would be a silent hand-off); it is reported with a NOTICE and left for an owner to settle.

-- The admin role exists wherever bootstrap ran; make sure of it for the fallback below.
INSERT INTO "Role" ("id", "key", "label")
VALUES (gen_random_uuid(), 'admin', 'Administrator')
ON CONFLICT ("key") DO NOTHING;

-- 1. A linked pair fills a missing owner from its partner (a route app with no owner takes its
--    sign-in app's owner, and the reverse). Only a missing side is filled.
UPDATE "Application" AS app
SET "ownerId" = sso."ownerId", "ownerRoleId" = sso."ownerRoleId"
FROM "AppRoute" AS route
JOIN "Application" AS sso ON sso."id" = route."ssoApplicationId"
WHERE route."applicationId" = app."id"
  AND app."ownerId" IS NULL AND app."ownerRoleId" IS NULL
  AND (sso."ownerId" IS NOT NULL OR sso."ownerRoleId" IS NOT NULL);

UPDATE "Application" AS sso
SET "ownerId" = app."ownerId", "ownerRoleId" = app."ownerRoleId"
FROM "AppRoute" AS route
JOIN "Application" AS app ON app."id" = route."applicationId"
WHERE route."ssoApplicationId" = sso."id"
  AND sso."ownerId" IS NULL AND sso."ownerRoleId" IS NULL
  AND (app."ownerId" IS NOT NULL OR app."ownerRoleId" IS NOT NULL);

-- 2. What is still ownerless belongs to the admin role.
UPDATE "Application"
SET "ownerRoleId" = (SELECT "id" FROM "Role" WHERE "key" = 'admin')
WHERE "ownerId" IS NULL AND "ownerRoleId" IS NULL;

-- 3. Pairs that still disagree are left as they are, and reported.
DO $$
DECLARE
  pair record;
BEGIN
  FOR pair IN
    SELECT app."slug" AS route_slug, sso."slug" AS sso_slug,
           app."ownerId" AS app_person, app."ownerRoleId" AS app_role,
           sso."ownerId" AS sso_person, sso."ownerRoleId" AS sso_role
    FROM "AppRoute" AS route
    JOIN "Application" AS app ON app."id" = route."applicationId"
    JOIN "Application" AS sso ON sso."id" = route."ssoApplicationId"
    WHERE app."ownerId" IS DISTINCT FROM sso."ownerId"
       OR app."ownerRoleId" IS DISTINCT FROM sso."ownerRoleId"
  LOOP
    RAISE NOTICE 'app_owner_required: route app % and sign-in app % have different owners (route: person %, role %; sign-in: person %, role %); left unchanged',
      pair.route_slug, pair.sso_slug,
      COALESCE(pair.app_person::text, '-'), COALESCE(pair.app_role::text, '-'),
      COALESCE(pair.sso_person::text, '-'), COALESCE(pair.sso_role::text, '-');
  END LOOP;
END $$;

ALTER TABLE "Application" DROP CONSTRAINT "Application_one_owner";
ALTER TABLE "Application" ADD CONSTRAINT "Application_one_owner"
  CHECK (num_nonnulls("ownerId", "ownerRoleId") = 1);

-- An app whose owner goes away (the person or team role is deleted, ON DELETE SET NULL) falls
-- to the admin role instead of being left without one.
CREATE FUNCTION "application_owner_fallback"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."ownerId" IS NULL AND NEW."ownerRoleId" IS NULL THEN
    SELECT "id" INTO NEW."ownerRoleId" FROM "Role" WHERE "key" = 'admin';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "application_owner_fallback"
  BEFORE INSERT OR UPDATE OF "ownerId", "ownerRoleId" ON "Application"
  FOR EACH ROW EXECUTE FUNCTION "application_owner_fallback"();

-- A new owner for either half of a route and its sign-in app is the owner of both. Only a
-- direct change propagates: the copy it makes (and a deleted owner's SET NULL, which reaches
-- both rows by itself) runs nested and stops here. Callers that change an owner lock both rows
-- first, in id order (apps/api admin/app-access.ts `lockAppOwnerPair`), so two hand-offs of one
-- pair cannot deadlock.
CREATE FUNCTION "application_owner_pair"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF pg_trigger_depth() > 1 THEN
    RETURN NULL;
  END IF;
  UPDATE "Application" AS other
  SET "ownerId" = NEW."ownerId", "ownerRoleId" = NEW."ownerRoleId"
  FROM "AppRoute" AS route
  WHERE ((route."applicationId" = NEW."id" AND other."id" = route."ssoApplicationId")
      OR (route."ssoApplicationId" = NEW."id" AND other."id" = route."applicationId"))
    AND (other."ownerId" IS DISTINCT FROM NEW."ownerId"
      OR other."ownerRoleId" IS DISTINCT FROM NEW."ownerRoleId");
  RETURN NULL;
END $$;
CREATE TRIGGER "application_owner_pair"
  AFTER UPDATE OF "ownerId", "ownerRoleId" ON "Application"
  FOR EACH ROW
  WHEN (OLD."ownerId" IS DISTINCT FROM NEW."ownerId"
    OR OLD."ownerRoleId" IS DISTINCT FROM NEW."ownerRoleId")
  EXECUTE FUNCTION "application_owner_pair"();

-- Linking a sign-in app to a route needs both owners to be the same already. Linking never
-- transfers ownership; the app layer refuses a mismatch (`sso_owner_mismatch`) under lock, and
-- this trigger is the backstop for any other writer.
CREATE FUNCTION "app_route_sso_owner"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  app_row "Application";
  sso_row "Application";
BEGIN
  SELECT * INTO app_row FROM "Application" WHERE "id" = NEW."applicationId";
  SELECT * INTO sso_row FROM "Application" WHERE "id" = NEW."ssoApplicationId";
  IF app_row."ownerId" IS DISTINCT FROM sso_row."ownerId"
    OR app_row."ownerRoleId" IS DISTINCT FROM sso_row."ownerRoleId" THEN
    RAISE EXCEPTION 'sso_owner_mismatch' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END $$;
CREATE TRIGGER "app_route_sso_owner"
  AFTER INSERT OR UPDATE OF "ssoApplicationId" ON "AppRoute"
  FOR EACH ROW
  WHEN (NEW."ssoApplicationId" IS NOT NULL)
  EXECUTE FUNCTION "app_route_sso_owner"();
