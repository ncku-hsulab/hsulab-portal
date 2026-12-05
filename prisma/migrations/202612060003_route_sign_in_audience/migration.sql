-- A sign-in route needs someone who may sign in: members, external people or both. The API
-- already refuses it (`audience_required`); the database now does too, for any other writer.
-- Production had no such rows when this was added (checked read-only on 2026-12-06).
ALTER TABLE "AppRoute" ADD CONSTRAINT "AppRoute_sign_in_audience"
  CHECK ("accessMode" <> 'SIGN_IN' OR "membersEnabled" OR "externalsEnabled");
