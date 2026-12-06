-- Background jobs wake on notifications instead of polling.
-- Payloads only name what moved; readers fetch the rest. NOTIFY is delivered at commit (none on
-- rollback), and duplicates within one transaction are folded into one.

-- The jobs channel (lib/schedule.ts): the topic is the trigger's argument.
CREATE FUNCTION "jobs_notify"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('hsulab_jobs', TG_ARGV[0]);
  RETURN NULL;
END;
$$;

-- A queued delivery is sent at once by whichever replica holds the delivery job.
CREATE TRIGGER "jobs_notify_delivery" AFTER INSERT ON "NotificationDelivery"
  FOR EACH STATEMENT EXECUTE FUNCTION "jobs_notify"('notification-delivery');

-- NAS reconciliation builds the desired state from these columns (nasDesired): an assignment,
-- a revocation or a disabled account reaches DSM without waiting for the next pass.
CREATE TRIGGER "jobs_notify_nas" AFTER UPDATE OF "status", "nasTier", "username", "email", "nasAccessUpdatedAt"
  ON "User" FOR EACH ROW
  WHEN (OLD."status" IS DISTINCT FROM NEW."status"
    OR OLD."nasTier" IS DISTINCT FROM NEW."nasTier"
    OR OLD."username" IS DISTINCT FROM NEW."username"
    OR OLD."email" IS DISTINCT FROM NEW."email"
    OR OLD."nasAccessUpdatedAt" IS DISTINCT FROM NEW."nasAccessUpdatedAt")
  EXECUTE FUNCTION "jobs_notify"('nas');
CREATE TRIGGER "jobs_notify_nas_insert" AFTER INSERT ON "User" FOR EACH ROW
  WHEN (NEW."nasAccessUpdatedAt" IS NOT NULL)
  EXECUTE FUNCTION "jobs_notify"('nas');
