-- hsulab:online-safe
-- HsuLab CLI sign-ins never take sign-in requests (2026-12-07): match the stored flag to the rule.
-- Data only: an UPDATE of one boolean, safe while the previous release keeps serving.
UPDATE "Session"
SET "acceptsSignInRequests" = false
WHERE "userAgent" ~ '^HsuLab CLI( \(.*\))?$' AND "acceptsSignInRequests";
