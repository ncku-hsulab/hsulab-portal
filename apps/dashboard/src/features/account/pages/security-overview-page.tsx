import { Bot, KeyRound, Link2, MonitorSmartphone, Smartphone } from "lucide-react";
import { getIdentities, getMfaStatus, getPasskeys, getSessions } from "@/api/client";
import type { RoutePath } from "@/app/routes";
import { DrillList } from "@/components/drill-list";
import { PageHeader } from "@/components/page-layout";
import { providerLabel } from "@/components/provider-icons";
import { useSigningDevicesRow } from "@/features/connect/signing-devices/signing-row";
import { useResource } from "@/hooks/use-resource";

type Loaded<T> = ReturnType<typeof useResource<T>>[0];

/** A one-line state per section; the section's own page holds the details and actions. */
const summarize = <T,>(resource: Loaded<T>, describe: (value: T) => string) =>
  resource.status === "ready"
    ? describe(resource.value)
    : resource.status === "loading"
      ? "…"
      : "暫時無法載入";

/** Sign-in methods and devices, one row each; every row opens its own page. */
export function SecurityOverviewPage({ goTo }: { goTo: (path: RoutePath) => void }) {
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [mfa] = useResource(getMfaStatus, ["account", "mfa"]);
  const [identities] = useResource(getIdentities, ["account", "identities"]);
  const [sessions] = useResource(getSessions, ["account", "sessions"]);
  const signing = useSigningDevicesRow();
  const open = (href: string) => goTo(href as RoutePath);

  return (
    <>
      <PageHeader title="帳號安全" />
      <h2 className="mb-2 px-1 text-[13px] font-medium text-muted-foreground">登入方式</h2>
      <DrillList
        label="登入方式"
        onOpen={open}
        items={[
          {
            href: "/security/passkeys",
            tour: "security-passkey",
            icon: KeyRound,
            title: "Passkey",
            summary: summarize(passkeys, (list) =>
              list.length ? `已註冊 ${list.length} 把` : "尚未註冊",
            ),
            tone: passkeys.status === "ready" && passkeys.value.length ? "good" : "default",
          },
          {
            href: "/security/authenticator",
            tour: "security-authenticator",
            icon: Smartphone,
            title: "驗證器與復原碼",
            summary: summarize(mfa, (status) =>
              status.totpEnabled
                ? `已啟用 · 剩 ${status.recoveryCodesRemaining} 組復原碼`
                : status.available
                  ? "未啟用"
                  : "伺服器尚未開放",
            ),
            tone: mfa.status === "ready" && mfa.value.totpEnabled ? "good" : "default",
          },
          {
            href: "/security/linked",
            tour: "security-linked",
            icon: Link2,
            title: "連結的帳號",
            summary: summarize(identities, (list) =>
              list.length
                ? list.map((item) => `${providerLabel[item.provider]} @${item.username}`).join("、")
                : "尚未連結",
            ),
          },
        ]}
      />
      <h2 className="mt-7 mb-2 px-1 text-[13px] font-medium text-muted-foreground">裝置</h2>
      <DrillList
        label="裝置"
        onOpen={open}
        items={[
          {
            href: "/security/sessions",
            tour: "security-sessions",
            icon: MonitorSmartphone,
            title: "登入裝置",
            summary: summarize(sessions, (list) => `${list.length} 個有效登入`),
          },
          {
            href: "/security/tokens",
            icon: Bot,
            title: "存取權杖",
            summary: "讓工具與腳本不經登入呼叫應用的 API",
          },
          ...(signing ? [signing] : []),
        ]}
      />
    </>
  );
}
