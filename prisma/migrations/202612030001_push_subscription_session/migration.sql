-- A push subscription remembers the sign-in that registered it, so a signing request or a
-- CLI sign-in prompt can leave out the requesting session's own devices.
ALTER TABLE "PushSubscription" ADD COLUMN "sessionId" UUID;

CREATE INDEX "PushSubscription_sessionId_idx" ON "PushSubscription"("sessionId");

ALTER TABLE "PushSubscription" ADD CONSTRAINT "PushSubscription_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE SET NULL ON UPDATE CASCADE;
