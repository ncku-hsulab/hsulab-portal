import { NavigationRow, RowIcon, Section, ValueRow } from "@/components/list";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

const choices: { kind: NewKind; title: string; hint: string }[] = [
  { kind: "bookmark", title: "書籤", hint: "在入口放一個連結，不管登入" },
  { kind: "sso", title: "單一登入應用", hint: "服務支援 OIDC 或 SAML，用 HsuLab 帳號登入" },
  { kind: "route", title: "路由", hint: "幫服務取個網址，可以要求先登入 HsuLab" },
];

/** 新增: pick what to add, then its own short steps. The page around it gives the title. */
export function NewItemChooser({
  hrefOf,
  pick,
  routeBlocked,
}: {
  hrefOf: (kind: NewKind) => string;
  pick: (kind: NewKind) => void;
  /** Why a route cannot be added yet (no domain or no networks), or null. */
  routeBlocked: string | null;
}) {
  return (
    <div data-tour="app-new-type">
      <Section label="要新增什麼">
        {choices.map(({ kind, title, hint }) => {
          const blocked = kind === "route" ? routeBlocked : null;
          const icon = <RowIcon icon={kindMeta[kind].icon} />;
          return blocked ? (
            <ValueRow key={kind} leading={icon} label={title} detail={blocked} disabled />
          ) : (
            <NavigationRow
              key={kind}
              href={hrefOf(kind)}
              onNavigate={() => pick(kind)}
              leading={icon}
              title={title}
              subtitle={hint}
            />
          );
        })}
      </Section>
    </div>
  );
}
