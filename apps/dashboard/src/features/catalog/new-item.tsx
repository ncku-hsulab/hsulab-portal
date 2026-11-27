import { ChevronRight } from "lucide-react";
import type { MouseEvent } from "react";
import { SubHeader } from "@/components/settings-page";
import { cn } from "@/lib/utils";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

const choices: { kind: NewKind; title: string; hint: string }[] = [
  { kind: "bookmark", title: "書籤", hint: "在入口放一個連結，不管登入" },
  { kind: "sso", title: "單一登入應用", hint: "服務支援 OIDC 或 SAML，用 HsuLab 帳號登入" },
  { kind: "route", title: "路由", hint: "幫服務取個網址，可以要求先登入 HsuLab" },
];

/** 新增: pick what to add, then its own short form. */
export function NewItemChooser({
  back,
  hrefOf,
  pick,
  routeBlocked,
}: {
  back: () => void;
  hrefOf: (kind: NewKind) => string;
  pick: (kind: NewKind) => void;
  /** Why a route cannot be added yet (no domain or no networks), or null. */
  routeBlocked: string | null;
}) {
  function open(event: MouseEvent<HTMLAnchorElement>, kind: NewKind) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    event.preventDefault();
    pick(kind);
  }
  return (
    <>
      <SubHeader
        back="應用目錄"
        onBack={back}
        title="新增"
        info="三種都會出現在應用列表，類別共用。之後在同一個頁面調整設定。"
      />
      <ul data-tour="app-new-type" aria-label="要新增什麼" className="grid gap-2.5">
        {choices.map(({ kind, title, hint }) => {
          const meta = kindMeta[kind];
          const Icon = meta.icon;
          const blocked = kind === "route" ? routeBlocked : null;
          const body = (
            <>
              <span
                className={cn(
                  "grid size-11 shrink-0 place-items-center rounded-xl",
                  blocked ? "bg-muted text-muted-foreground" : meta.tile,
                )}
              >
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold">{title}</span>
                <span className="block text-[13px] text-muted-foreground">{blocked ?? hint}</span>
              </span>
            </>
          );
          return (
            <li key={kind}>
              {blocked ? (
                <div
                  aria-disabled
                  className="flex min-h-18 items-center gap-3.5 rounded-2xl bg-card/60 px-4 py-3.5 text-muted-foreground"
                >
                  {body}
                </div>
              ) : (
                <a
                  href={hrefOf(kind)}
                  onClick={(event) => open(event, kind)}
                  className="group flex min-h-18 items-center gap-3.5 rounded-2xl bg-card px-4 py-3.5 transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                >
                  {body}
                  <ChevronRight
                    className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                    aria-hidden
                  />
                </a>
              )}
            </li>
          );
        })}
      </ul>
    </>
  );
}
