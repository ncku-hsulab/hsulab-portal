import {
  Bookmark,
  Check,
  Copy,
  KeyRound,
  ShieldCheck,
  Waypoints,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import type { AdminApp } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { cn } from "@/lib/utils";

export const typeMeta: Record<
  AdminApp["type"],
  { label: string; short: string; hint: string; icon: LucideIcon }
> = {
  BOOKMARK: { label: "書籤", short: "書籤", hint: "只在入口顯示連結", icon: Bookmark },
  OIDC: { label: "OIDC 單一登入", short: "OIDC", hint: "應用以 OIDC 向入口登入", icon: KeyRound },
  SAML: {
    label: "SAML 單一登入",
    short: "SAML",
    hint: "應用以 SAML 向入口登入",
    icon: ShieldCheck,
  },
  FORWARD_AUTH: {
    label: "前置驗證",
    short: "前置驗證",
    hint: "gateway 先驗證再轉送",
    icon: Waypoints,
  },
};

/** What enabling means for each type, shown before it is confirmed. */
export function typeNote(app: Pick<AdminApp, "type">): string {
  switch (app.type) {
    case "BOOKMARK":
      return "書籤只決定誰在入口看得到它，不保護目的網址。";
    case "OIDC":
      return "請先在「SSO 設定」配置回呼網址，並把 Client ID 與 secret 填入目的應用。";
    case "SAML":
      return "請先在「SSO 設定」匯入 SP metadata，並把 IdP metadata 或公開憑證填入目的應用。";
    case "FORWARD_AUTH":
      return "需要伺服器已配置 ForwardAuth gateway 與金鑰；啟用不代表代理路由已部署。";
  }
}

export { roleChoices, roleText } from "@/lib/roles";

export const isSso = (app: Pick<AdminApp, "type">) => app.type === "OIDC" || app.type === "SAML";

/** One value to copy into the other application: label above, monospace value, copy button. */
export function CopyRow({ label, value }: { label: string; value: string | null }) {
  const [copied, setCopied] = useState(false);
  if (value === null || value === "") return null;
  return (
    <li className="flex min-h-14 items-center gap-3 px-4 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] text-muted-foreground">{label}</span>
        <code className="block font-mono text-[13px] break-all whitespace-pre-wrap">{value}</code>
      </span>
      <button
        type="button"
        aria-label={`複製 ${label}`}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          } catch {
            toast.error("無法存取剪貼簿，請手動複製。");
          }
        }}
        className={cn(
          "grid size-10 shrink-0 place-items-center rounded-full transition-colors hover:bg-muted",
          copied ? "text-success" : "text-muted-foreground",
        )}
      >
        {copied ? (
          <Check className="size-4" aria-hidden />
        ) : (
          <Copy className="size-4" aria-hidden />
        )}
      </button>
    </li>
  );
}

/** The frameless shared list (components/rows). */
export { rowsClass as listClass } from "@/components/rows";

/** Fields of one app that a settings page may change. */
export type AppChanges = components["schemas"]["UpdateApplication"];
