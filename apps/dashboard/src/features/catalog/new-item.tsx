import { Cable, Network, ShieldCheck } from "lucide-react";
import { NavigationRow, RowIcon, Section, ValueRow } from "@/components/list";
import { connections, kinds } from "@/features/app-kinds/copy";
import { HelpDiagram } from "@/features/app-kinds/diagrams";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

/** A 自架服務's two ways in, shown on its row before it is picked. */
function ConnectionChips() {
  const chips = [
    { icon: Network, ...connections.address },
    { icon: Cable, ...connections.machine },
  ];
  return (
    <span className="mt-1.5 flex flex-wrap gap-1.5">
      {chips.map(({ icon: Icon, name, line }) => (
        <span
          key={name}
          title={line}
          className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[12px] text-foreground/80"
        >
          <Icon className="size-3" aria-hidden />
          {name}
        </span>
      ))}
    </span>
  );
}

/**
 * 新增應用: the three kinds, each with one line, examples and what it protects; under them an
 * animated comparison of who checks the sign-in. The page around it gives the title and 說明.
 */
export function NewItemChooser({
  hrefOf,
  pick,
  routeBlocked,
}: {
  hrefOf: (kind: NewKind) => string;
  pick: (kind: NewKind) => void;
  /** Why a 自架服務 cannot be added yet (no domain or no way to connect), or null. */
  routeBlocked: string | null;
}) {
  return (
    <div data-tour="app-new-type">
      <Section label="要新增什麼" footer="之後都能在應用頁面修改。">
        {kinds.map(({ kind, name, line, examples, protects }) => {
          const blocked = kind === "route" ? routeBlocked : null;
          const icon = <RowIcon icon={kindMeta[kind].icon} />;
          const subtitle = (
            <span className="grid gap-0.5">
              <span className="text-foreground/85">{line}</span>
              <span>例如 {examples}</span>
              <span className="flex items-start gap-1">
                <ShieldCheck className="mt-[0.2em] size-3.5 shrink-0" aria-hidden />
                <span>{protects}</span>
              </span>
              {kind === "route" && <ConnectionChips />}
            </span>
          );
          return blocked ? (
            <ValueRow key={kind} leading={icon} label={name} detail={blocked} disabled />
          ) : (
            <NavigationRow
              key={kind}
              href={hrefOf(kind)}
              onNavigate={() => pick(kind)}
              leading={icon}
              title={name}
              subtitle={subtitle}
            />
          );
        })}
      </Section>
      <Section caption="差在哪裡" info="點下面的圓點切換；完整說明在右上角的「說明」。">
        <li className="px-4 pt-1 pb-3">
          <HelpDiagram id="kinds" className="my-1" />
        </li>
      </Section>
    </div>
  );
}
