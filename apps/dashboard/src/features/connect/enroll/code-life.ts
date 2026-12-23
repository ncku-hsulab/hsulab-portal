import { useEffect, useState } from "react";
import type { EnrollmentPreview } from "../api/types";
import { isConnectError } from "../api/request";
import { isObject } from "@/lib/connect-jcs";
import { openSignable, APPROVAL_TYPE } from "../signing/document";

/*
 * How long an enrollment code lasts. Connect alone decides that a code ended: the page reads the
 * code again while nothing is signed, and a code it no longer finds is over. The time shown is only
 * a display, and never compares this computer's clock with Connect's: both ends come from Connect
 * (the draft's `issuedAt` is its clock at that read), and from there only elapsed time is counted.
 * So a wrong clock here neither ends a valid code nor keeps an ended one going.
 */

/** How often an unsigned code is read again. A read that finds it costs nothing of the limit. */
export const CODE_CHECK_MS = 20_000;

/**
 * Milliseconds left when the preview was read; null when Connect does not say when it ends. The
 * draft carries whole seconds, so up to one is taken off: never more than there is.
 */
export function lifeAt(expiresAt: string | undefined, issuedAt: unknown): number | null {
  if (!expiresAt || typeof issuedAt !== "string") return null;
  const left = Date.parse(expiresAt) - Date.parse(issuedAt) - 999;
  return Number.isFinite(left) ? Math.max(0, left) : null;
}

/** 「剩 9 分鐘」, and the seconds in the last minute. */
export function lifeWords(left: number): string {
  const seconds = Math.max(0, Math.ceil(left / 1000));
  return seconds > 60 ? `剩 ${Math.ceil(seconds / 60)} 分鐘` : `剩 ${seconds} 秒`;
}

/** Whether the approval was refused because the code ended while it was being signed. */
export const codeEnded = (failure: unknown) =>
  isConnectError(failure) && (failure.code === "enrollment_expired" || failure.httpStatus === 404);

/** The time left of the code last read, each second; `onEnd` when it reaches zero. */
export function useCodeLife(preview: EnrollmentPreview | null, onEnd: () => void): number | null {
  const [end, setEnd] = useState<number | null>(null);
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    if (!preview) return setEnd(null);
    const read = performance.now();
    let live = true;
    void openSignable(preview.approvalDraft, APPROVAL_TYPE).then(
      ({ genesis }) => {
        const left = lifeAt(preview.expiresAt, isObject(genesis) ? genesis.issuedAt : undefined);
        if (live) setEnd(left === null ? null : read + left);
      },
      () => live && setEnd(null),
    );
    return () => void (live = false);
  }, [preview]);
  useEffect(() => {
    if (end === null) return;
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, [end]);
  const over = end !== null && now >= end;
  useEffect(() => {
    if (!over) return;
    // Asked, not assumed: the answer ends the flow, or says how long is left after all.
    const timer = window.setTimeout(onEnd, 500);
    return () => window.clearTimeout(timer);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once for each read that says so
  }, [over, end]);
  return end === null ? null : Math.max(0, end - now);
}
