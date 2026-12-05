import { toast } from "sonner";
import { followApplied, type Applied } from "../api/client";
import { SLOW_APPLY_MS } from "./live-applied";

let toldAboutNotices = false;

/** The toast's title for where a signed version stands on the machine. */
export function appliedToastTitle(state: Applied["applied"], machine: string) {
  if (state === "queued") return `已簽署 · ${machine} 上線後生效`;
  if (state === "sent") return `已送到 ${machine}，套用中…`;
  return `已生效 · ${machine}`;
}

/**
 * After a signed change: 「已生效」 with a 10-second 復原 once the daemon acknowledged the version
 * (`appliedPolicyVersion`), 「上線後生效」 while it is offline, or 「套用中…」 while the daemon is
 * applying it by itself (nothing is approved on the machine). A "sent" toast keeps following the
 * machine and turns into 已生效 when it reports (2026-12-06). Undo is a revoke, so it needs no
 * signature. `grant`: a new grant, the only change that raises a notice on the owner's other
 * machines (PROTOCOL.md 3.5.4); the first one says so.
 */
export function announceApplied({
  machine,
  applied,
  undo,
  grant = false,
}: {
  machine: string;
  applied: Applied | void;
  undo?: () => Promise<void>;
  grant?: boolean;
}) {
  const state = applied?.applied ?? "machine";
  const description =
    grant && !toldAboutNotices ? "你的其他機器會跳出系統通知，可以直接撤銷。" : undefined;
  if (grant) toldAboutNotices = true;
  const action = undo
    ? {
        label: "復原",
        onClick: () => {
          void undo().then(
            () => toast.success("已復原"),
            () => toast.error("復原失敗，請到存取與分享結束這項存取。"),
          );
        },
      }
    : undefined;
  const options = { description, action };
  if (state !== "sent" || !applied) {
    toast.success(appliedToastTitle(state, machine), { ...options, duration: 10_000 });
    return;
  }

  const id = toast.loading(appliedToastTitle("sent", machine), options);
  const slow = window.setTimeout(
    () =>
      toast.message(`已送到 ${machine}`, {
        id,
        description: "機器還沒回報，可以先離開，套用後會在機器頁更新。",
        action,
        duration: 10_000,
      }),
    SLOW_APPLY_MS,
  );
  void followApplied(applied, { limitMs: SLOW_APPLY_MS }).then((next) => {
    if (next.applied === "sent") return;
    window.clearTimeout(slow);
    toast.success(appliedToastTitle(next.applied, machine), { ...options, id, duration: 10_000 });
  });
}
