import { useCallback } from "react";
import { AccessSheet } from "./access-sheet";
import { namesFor } from "./names";
import type { UrlTarget } from "./url-access";
import { planUrlAccess, type UrlPlan } from "./url-access-sign";

const describe = (plan: UrlPlan) => `${plan.machine.name} · ${plan.service}（${plan.port}）`;

/** 「開放網址」: what a URL to this service still needs, signed (url-access-sign.ts). */
export function UrlAccessSheet({
  target,
  onClose,
  onDone,
}: {
  target: UrlTarget;
  onClose: () => void;
  onDone: () => void;
}) {
  const load = useCallback(
    ({ session }: { session: boolean }) => planUrlAccess(target, namesFor, { session }),
    [target],
  );
  return (
    <AccessSheet
      title="開放網址"
      purpose="開放網址"
      info="機器只接受你簽署的變更。允許後，網址閘道才能連到這個連接埠；誰能開啟網址在應用的「存取」設定。"
      description={describe}
      load={load}
      onClose={onClose}
      onDone={() => onDone()}
    />
  );
}
