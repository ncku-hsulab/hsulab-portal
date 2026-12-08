-- Every app has exactly one owner (2026-12-08): one person or one role. 「無」 is gone; what was
-- ownerless belongs to the admin role, which is what 無 meant. A route's linked sign-in app is
-- part of the route's entry, so the two always share the route's owner.

-- The admin role exists wherever bootstrap ran; make sure of it for the fallback below.
INSERT INTO "Role" ("id", "key", "label")
VALUES (gen_random_uuid(), 'admin', 'Administrator')
ON CONFLICT ("key") DO NOTHING;

UPDATE "Application"
SET "ownerRoleId" = (SELECT "id" FROM "Role" WHERE "key" = 'admin')
WHERE "ownerId" IS NULL AND "ownerRoleId" IS NULL;

UPDATE "Application" AS sso
SET "ownerId" = app."ownerId", "ownerRoleId" = app."ownerRoleId"
FROM "AppRoute" AS route
JOIN "Application" AS app ON app."id" = route."applicationId"
WHERE route."ssoApplicationId" = sso."id"
  AND (sso."ownerId" IS DISTINCT FROM app."ownerId"
    OR sso."ownerRoleId" IS DISTINCT FROM app."ownerRoleId");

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
-- both rows by itself) runs nested and stops here.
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

-- Linking a sign-in app to a route hands it to the route's owner.
CREATE FUNCTION "app_route_sso_owner"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE "Application" AS sso
  SET "ownerId" = app."ownerId", "ownerRoleId" = app."ownerRoleId"
  FROM "Application" AS app
  WHERE app."id" = NEW."applicationId" AND sso."id" = NEW."ssoApplicationId"
    AND (sso."ownerId" IS DISTINCT FROM app."ownerId"
      OR sso."ownerRoleId" IS DISTINCT FROM app."ownerRoleId");
  RETURN NULL;
END $$;
CREATE TRIGGER "app_route_sso_owner"
  AFTER INSERT OR UPDATE OF "ssoApplicationId" ON "AppRoute"
  FOR EACH ROW
  WHEN (NEW."ssoApplicationId" IS NOT NULL)
  EXECUTE FUNCTION "app_route_sso_owner"();
