/**
 * 輪替, the same for API 權杖 and 路由存取權杖: a new secret is shown once, and the old one keeps
 * working until `previousValidUntil` (24 hours unless 立即撤銷舊密鑰 ends it sooner).
 */

/** How long the old secret keeps working after 輪替 (the server's own maximum). */
export const ROTATION_OVERLAP_HOURS = 24;

/** Whether an old secret still works now. */
export const previousWorks = (previousValidUntil: string | null, now = Date.now()) =>
  previousValidUntil !== null && Date.parse(previousValidUntil) > now;

/** When the old secret stops working, as people read it: 「12月7日 下午2:30」. */
export const previousEnds = (previousValidUntil: string) =>
  new Date(previousValidUntil).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
