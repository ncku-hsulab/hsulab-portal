-- Realtime events for open pages (docs/REALTIME.md).
CREATE TABLE "RealtimeEvent" (
    "id" BIGSERIAL NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "userIds" UUID[],
    "roles" TEXT[],
    "everyone" BOOLEAN NOT NULL DEFAULT false,
    "data" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RealtimeEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "RealtimeEvent_createdAt_idx" ON "RealtimeEvent"("createdAt");

-- One NOTIFY per inserting statement, delivered at commit (none on rollback). The payload is
-- empty: every replica reads the rows after the last id it delivered.
CREATE FUNCTION "realtime_notify"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM pg_notify('hsulab_events', '');
  RETURN NULL;
END;
$$;
CREATE TRIGGER "realtime_notify" AFTER INSERT ON "RealtimeEvent"
  FOR EACH STATEMENT EXECUTE FUNCTION "realtime_notify"();

-- Presence: when an open stream last vouched for a sign-in.
ALTER TABLE "Session" ADD COLUMN "streamSeenAt" TIMESTAMP(3);
