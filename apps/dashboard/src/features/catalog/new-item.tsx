import { Check, Minus } from "lucide-react";
import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { FlowFooter } from "@ncku-hsulab/ui/flow-dialog";
import { Footnote } from "@ncku-hsulab/ui/list";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { Button } from "@ncku-hsulab/ui/button";
import { connections, kindName, stageNotes } from "@/features/app-kinds/copy";
import { picker } from "@/features/app-kinds/copy";
import { KindStage, type RouteVia } from "@/features/app-kinds/kind-stage";
import { DocLink } from "@/features/docs/doc-link";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

export type { RouteVia } from "@/features/app-kinds/kind-stage";

const ORDER: NewKind[] = ["bookmark", "sso", "route"];

/**
 * 新增應用's first step, inside its dialog (2026-12-06): the three kinds (tiles; a segmented
 * control on phones), one picture that morphs between them, and the table that compares what
 * each protects. Labels only; 說明 explains.
 */
export function NewItemChooser({
  kind,
  setKind,
  via,
  setVia,
  routeBlocked,
  routePending = false,
  onNext,
}: {
  kind: NewKind;
  setKind: (kind: NewKind) => void;
  via: RouteVia;
  setVia: (via: RouteVia) => void;
  /** Why a 自架服務 cannot be added yet (no domain), or null. */
  routeBlocked: string | null;
  /** 自架服務's settings are still loading: 下一步 waits (a spinner only past 300 ms). */
  routePending?: boolean;
  onNext: () => void;
}) {
  const phone = !useMediaQuery("(min-width: 640px)");
  const blocked = kind === "route" ? routeBlocked : null;
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const scene = kind === "route" ? (`route-${via}` as const) : kind;
  const note = stageNotes[scene];

  return (
    <div className="flex flex-col gap-4">
      {phone ? (
        <Segmented
          label="要新增什麼"
          value={kind}
          onChange={setKind}
          stretch
          options={ORDER.map((value) => ({
            value,
            label: value === "sso" ? "單一登入" : kindName[value],
          }))}
        />
      ) : (
        <Tiles kind={kind} setKind={setKind} />
      )}

      <section
        aria-label={`${kindName[kind]}：訪客怎麼連到服務`}
        // Tours wait for this: 自架服務 through Connect is chosen.
        data-tour={kind === "route" && via === "machine" ? "app-new-via-machine" : undefined}
        className="touch-pan-y rounded-[20px] bg-card px-3 pt-2 pb-3"
        // Phones: a sideways swipe on the picture moves to the next kind.
        onPointerDown={(event) => {
          if (event.pointerType === "touch") swipe.current = { x: event.clientX, y: event.clientY };
        }}
        onPointerUp={(event) => {
          const from = swipe.current;
          swipe.current = null;
          if (!from) return;
          const dx = event.clientX - from.x;
          if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(event.clientY - from.y) * 1.5) return;
          const index = ORDER.indexOf(kind) + (dx < 0 ? 1 : -1);
          if (index >= 0 && index < ORDER.length) setKind(ORDER[index]!);
        }}
      >
        <KindStage
          kind={kind}
          via={via}
          compact={phone}
          toolbar={
            kind === "route" &&
            !blocked && (
              <div data-tour="app-new-via" className={phone ? "w-full" : undefined}>
                <Segmented
                  label="連線方式"
                  value={via}
                  onChange={setVia}
                  stretch={phone}
                  options={[
                    { value: "address", label: connections.address.name },
                    { value: "machine", label: "Connect" },
                  ]}
                />
              </div>
            )
          }
          note={
            <Footnote
              className="mt-0 sm:px-0"
              infoLabel="這種方式"
              info={
                "info" in note ? (
                  <>
                    {note.info}{" "}
                    <DocLink
                      variant="info"
                      topic={scene === "route-address" ? "app-kinds" : "connect-paths"}
                      section={scene === "route-address" ? "direct-reach" : undefined}
                    />
                  </>
                ) : undefined
              }
            >
              {note.line}
            </Footnote>
          }
        />
      </section>

      {phone ? <KindChecks kind={kind} /> : <Compare kind={kind} setKind={setKind} />}

      <FlowFooter>
        <div className="flex items-center gap-3">
          {blocked && <p className="min-w-0 flex-1 text-[13px] text-warning">{blocked}</p>}
          <Button
            data-tour="app-new-next"
            className="ml-auto h-11 min-w-32 rounded-full max-sm:flex-1"
            disabled={Boolean(blocked)}
            pending={kind === "route" && routePending}
            onClick={() => !blocked && onNext()}
          >
            下一步
          </Button>
        </div>
      </FlowFooter>
    </div>
  );
}

/** The kinds as tiles: a radio group, arrow keys move between them. */
function Tiles({ kind, setKind }: { kind: NewKind; setKind: (kind: NewKind) => void }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (!step) return;
    event.preventDefault();
    const target = (index + step + ORDER.length) % ORDER.length;
    setKind(ORDER[target]!);
    refs.current[target]?.focus();
  }
  return (
    <div role="radiogroup" aria-label="要新增什麼" className="grid shrink-0 grid-cols-3 gap-2.5">
      {ORDER.map((value, index) => {
        const on = value === kind;
        const Icon = kindMeta[value].icon;
        return (
          <button
            key={value}
            ref={(node) => {
              refs.current[index] = node;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => setKind(value)}
            onKeyDown={(event) => onKeyDown(event, index)}
            className={cn(
              "flex min-w-0 items-center gap-3 rounded-2xl bg-card p-3 text-left ring-inset transition-[box-shadow,color] duration-200 motion-reduce:transition-none",
              on
                ? "text-foreground ring-2 ring-primary"
                : "text-muted-foreground ring-0 hover:bg-muted/60",
              "focus-inset [--focus-offset:-4px]",
            )}
          >
            <span
              className={cn(
                "grid size-9 shrink-0 place-items-center rounded-xl transition-colors duration-200 motion-reduce:transition-none",
                on ? "bg-primary text-primary-foreground" : "bg-muted",
              )}
            >
              <Icon className="size-[18px]" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[15px] font-semibold">{kindName[value]}</span>
              <span className="block truncate text-[13px] text-muted-foreground">
                {picker[value].short}
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}

// ── What each kind protects ──────────────────────────────────────────────────

type Cell = true | false | string;
const ROWS: { label: string; cells: Record<NewKind, Cell> }[] = [
  { label: "顯示在目錄", cells: { bookmark: true, sso: true, route: true } },
  { label: "HsuLab 登入", cells: { bookmark: false, sso: "服務自己檢查", route: "入口強制" } },
  { label: "限角色・外部人員", cells: { bookmark: false, sso: false, route: true } },
  { label: "路徑規則・權杖", cells: { bookmark: false, sso: false, route: true } },
];

function CellMark({ cell }: { cell: Cell }): ReactNode {
  if (cell === true) return <Check className="mx-auto size-4 text-success" aria-label="有" />;
  if (cell === false)
    return <Minus className="mx-auto size-4 text-muted-foreground/60" aria-label="沒有" />;
  return <span className="text-[13px]">{cell}</span>;
}

/** Tablets and desktops: the three kinds side by side; the chosen one's column stands out. */
function Compare({ kind, setKind }: { kind: NewKind; setKind: (kind: NewKind) => void }) {
  return (
    <table className="w-full shrink-0 table-fixed border-separate border-spacing-0 overflow-hidden rounded-[20px] bg-card text-center text-[14px]">
      <caption className="sr-only">三種應用的保護</caption>
      <thead>
        <tr>
          <td className="w-[30%]">
            <span className="sr-only">保護</span>
          </td>
          {ORDER.map((value) => (
            <th
              key={value}
              scope="col"
              className={cn(
                "cursor-pointer px-3 pt-3 pb-2 font-semibold transition-[opacity,background-color] duration-200 motion-reduce:transition-none",
                value === kind ? "bg-primary/8" : "opacity-45",
              )}
              onClick={() => setKind(value)}
            >
              {kindName[value]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {ROWS.map((row, index) => (
          <tr key={row.label}>
            <th
              scope="row"
              className={cn(
                "px-4 py-2 text-left font-normal text-muted-foreground",
                index > 0 && "border-t border-border/70",
              )}
            >
              {row.label}
            </th>
            {ORDER.map((value) => (
              <td
                key={value}
                className={cn(
                  "px-3 py-2 transition-colors duration-200 motion-reduce:transition-none",
                  index > 0 && "border-t border-border/70",
                  value === kind && "bg-primary/8 font-medium",
                  index === ROWS.length - 1 && "pb-3",
                )}
              >
                {/* Only the marks fade: the row's hairline stays whole. */}
                <span
                  className={cn(
                    "block transition-opacity duration-200 motion-reduce:transition-none",
                    value !== kind && "opacity-45",
                  )}
                >
                  <CellMark cell={row.cells[value]} />
                </span>
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Phones: the chosen kind's rows only. */
function KindChecks({ kind }: { kind: NewKind }) {
  return (
    <ul
      aria-label={`${kindName[kind]}的保護`}
      className="shrink-0 overflow-hidden rounded-[20px] bg-card text-[14px]"
    >
      {ROWS.map((row, index) => (
        <li
          key={row.label}
          className={cn(
            "flex min-h-11 items-center justify-between gap-3 px-4 py-2",
            index > 0 && "border-t border-border/70",
          )}
        >
          <span className="text-muted-foreground">{row.label}</span>
          <span className="min-w-6 text-right">
            <CellMark cell={row.cells[kind]} />
          </span>
        </li>
      ))}
    </ul>
  );
}
