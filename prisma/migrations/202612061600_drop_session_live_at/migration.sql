-- 用其他裝置核准登入: presence now comes from the realtime stream (Session.streamSeenAt).
ALTER TABLE "Session" DROP COLUMN "liveAt";
