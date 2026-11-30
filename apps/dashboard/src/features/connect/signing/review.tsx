import { toast } from "sonner";
import type { Applied } from "../api/client";

let toldAboutNotices = false;

/**
 * After a signed change: 「已生效」 with a 10-second 復原 once the daemon acknowledged the version
 * (`appliedPolicyVersion`), 「上線後生效」 while it is offline, or 「等待確認」 when it has not
 * answered yet. Undo is a revoke, so it needs no signature.
 */
export function announceApplied({
  machine,
  applied,
  undo,
}: {
  machine: string;
  applied: Applied | void;
  undo?: () => Promise<void>;
}) {
  const state = applied?.applied ?? "machine";
  const description = toldAboutNotices
    ? undefined
    : "你其他已加入的機器會跳出系統通知，可直接撤銷。";
  toldAboutNotices = true;
  const title =
    state === "queued"
      ? `已簽署 · ${machine} 上線後生效`
      : state === "sent"
        ? `已簽署 · 等待 ${machine} 確認`
        : `已生效 · ${machine}`;
  toast.success(title, {
    description,
    duration: 10_000,
    action: undo
      ? {
          label: "復原",
          onClick: () => {
            void undo().then(
              () => toast.success("已復原"),
              () => toast.error("復原失敗，請到存取與分享結束這項存取。"),
            );
          },
        }
      : undefined,
  });
}
