import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Check } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { RowIcon } from "@/components/list";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { connections, kindName, picker } from "@/features/app-kinds/copy";
import { KindDiagram } from "@/features/app-kinds/diagrams";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

/** How a new 自架服務 is reached, chosen here and carried into its 連線 step. */
export type RouteVia = "address" | "machine";

const ORDER: NewKind[] = ["bookmark", "sso", "route"];

/**
 * 新增應用: the three kinds told apart at a glance (the 說明 dialog explains them in depth).
 * Desktop: the kinds on the left, the focused one's picture and points on the right, 下一步
 * commits. Phone: one card per kind, swiped left and right, 選擇 on each.
 */
export function NewItemChooser({
  pick,
  routeBlocked,
}: {
  pick: (kind: NewKind, via?: RouteVia) => void;
  /** Why a 自架服務 cannot be added yet (no domain or no way to connect), or null. */
  routeBlocked: string | null;
}) {
  const wide = useMediaQuery("(min-width: 1024px)");
  // Without a way to connect, 直接連線 is not offered (the flow falls back to Connect).
  const [via, setVia] = useState<RouteVia>("address");
  return (
    <div data-tour="app-new-type">
      {wide ? (
        <TwoPanes pick={pick} routeBlocked={routeBlocked} via={via} setVia={setVia} />
      ) : (
        <Carousel pick={pick} routeBlocked={routeBlocked} via={via} setVia={setVia} />
      )}
    </div>
  );
}

type Props = {
  pick: (kind: NewKind, via?: RouteVia) => void;
  routeBlocked: string | null;
  via: RouteVia;
  setVia: (via: RouteVia) => void;
};

function TwoPanes({ pick, routeBlocked, via, setVia }: Props) {
  const [selected, setSelected] = useState<NewKind>("bookmark");
  const [hovered, setHovered] = useState<NewKind | null>(null);
  const shown = hovered ?? selected;
  const blocked = (kind: NewKind) => (kind === "route" ? routeBlocked : null);
  const rows = useRef<(HTMLButtonElement | null)[]>([]);
  // Up and down move between the kinds, as in a list.
  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const next = (index + step + ORDER.length) % ORDER.length;
    setSelected(ORDER[next]!);
    rows.current[next]?.focus();
  }
  return (
    <div className="grid grid-cols-[minmax(15rem,19rem)_1fr] items-start gap-5">
      <div
        role="radiogroup"
        aria-label="要新增什麼"
        className="overflow-hidden rounded-2xl bg-card"
        onMouseLeave={() => setHovered(null)}
      >
        {ORDER.map((kind, index) => {
          const on = kind === selected;
          return (
            <button
              key={kind}
              ref={(node) => {
                rows.current[index] = node;
              }}
              type="button"
              role="radio"
              aria-checked={on}
              tabIndex={on ? 0 : -1}
              onClick={() => setSelected(kind)}
              onDoubleClick={() => !blocked(kind) && pick(kind, kind === "route" ? via : undefined)}
              onMouseEnter={() => setHovered(kind)}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={cn(
                "flex w-full items-center gap-3 px-4 py-3 text-left transition-colors focus-visible:bg-muted focus-visible:outline-none [&+&]:border-t [&+&]:border-border/80",
                on ? "bg-primary/8" : "hover:bg-muted/60",
              )}
            >
              <RowIcon icon={kindMeta[kind].icon} />
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">{kindName[kind]}</span>
                <span className="block truncate text-[13px] text-muted-foreground">
                  {picker[kind].short}
                </span>
              </span>
              {on && <Check className="size-4 shrink-0 text-primary" aria-hidden />}
            </button>
          );
        })}
      </div>
      <div className="rounded-2xl bg-card p-5">
        <Fade id={shown}>
          <Preview kind={shown} blocked={blocked(shown)} via={via} setVia={setVia} />
        </Fade>
        <div className="mt-4 flex items-center justify-end gap-3 border-t border-border/80 pt-4">
          <span className="mr-auto text-[13px] text-muted-foreground">之後都能修改。</span>
          <Button
            disabled={Boolean(blocked(selected))}
            onClick={() => pick(selected, selected === "route" ? via : undefined)}
          >
            下一步
          </Button>
        </div>
      </div>
    </div>
  );
}

/** A quick crossfade when the preview changes (none with reduced motion). */
function Fade({ id, children }: { id: string; children: React.ReactNode }) {
  const reduced = useReducedMotion();
  if (reduced) return <>{children}</>;
  return (
    <AnimatePresence mode="wait" initial={false}>
      <m.div
        key={id}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.12 }}
      >
        {children}
      </m.div>
    </AnimatePresence>
  );
}

/** One kind: its picture, two or three points and, for 自架服務, how it is reached. */
function Preview({
  kind,
  blocked,
  via,
  setVia,
  card = false,
}: {
  kind: NewKind;
  blocked: string | null;
  via: RouteVia;
  setVia: (via: RouteVia) => void;
  /** A phone card: the one line under the title, and two points. */
  card?: boolean;
}) {
  return (
    <div>
      <KindDiagram kind={kind} className="mx-auto max-w-sm" />
      <h3 className="mt-3 text-[17px] font-semibold">{kindName[kind]}</h3>
      {card && <p className="text-[14px] text-foreground/85">{picker[kind].short}</p>}
      <ul className="mt-1.5 grid gap-1 text-[14px] text-muted-foreground">
        {picker[kind].points.slice(0, card ? 2 : 3).map((point) => (
          <li key={point} className="flex gap-2">
            <span aria-hidden className="mt-[0.55em] size-1 shrink-0 rounded-full bg-current" />
            {point}
          </li>
        ))}
      </ul>
      {kind === "route" &&
        (blocked ? (
          <p className="mt-3 text-[13px] text-warning">{blocked}</p>
        ) : (
          <div className="mt-3 flex items-center gap-3">
            <span className="text-[14px]">連線</span>
            <Segmented
              label="連線方式"
              value={via}
              onChange={setVia}
              options={[
                { value: "address", label: connections.address.name },
                { value: "machine", label: connections.machine.name },
              ]}
            />
          </div>
        ))}
    </div>
  );
}

/** Phone: one card per kind, swiped sideways; the dots follow and jump. */
function Carousel({ pick, routeBlocked, via, setVia }: Props) {
  const track = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    const node = track.current;
    if (!node) return;
    const onScroll = () => setIndex(Math.round(node.scrollLeft / Math.max(1, node.clientWidth)));
    node.addEventListener("scroll", onScroll, { passive: true });
    return () => node.removeEventListener("scroll", onScroll);
  }, []);
  const go = (next: number) =>
    track.current?.scrollTo({ left: next * track.current.clientWidth, behavior: "smooth" });
  return (
    <div>
      <div
        ref={track}
        role="group"
        aria-label="要新增什麼"
        className="-mx-4 flex snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {ORDER.map((kind, position) => {
          const blocked = kind === "route" ? routeBlocked : null;
          return (
            <section
              key={kind}
              aria-label={kindName[kind]}
              aria-hidden={position !== index}
              className="w-full shrink-0 snap-center px-4"
            >
              <div className="flex h-full flex-col rounded-2xl bg-card p-4">
                <Preview kind={kind} blocked={blocked} via={via} setVia={setVia} card />
                <div className="mt-auto pt-5">
                  <Button
                    className="w-full"
                    disabled={Boolean(blocked)}
                    tabIndex={position === index ? 0 : -1}
                    onClick={() => pick(kind, kind === "route" ? via : undefined)}
                  >
                    選擇{kindName[kind]}
                  </Button>
                </div>
              </div>
            </section>
          );
        })}
      </div>
      <div className="mt-3 flex justify-center gap-1.5" role="group" aria-label="切換種類">
        {ORDER.map((kind, position) => (
          <button
            key={kind}
            type="button"
            aria-label={kindName[kind]}
            aria-pressed={position === index}
            onClick={() => go(position)}
            className="grid size-8 place-items-center rounded-full focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <span
              className={cn(
                "block h-1.5 rounded-full transition-all",
                position === index ? "w-4 bg-primary" : "w-1.5 bg-muted-foreground/40",
              )}
            />
          </button>
        ))}
      </div>
    </div>
  );
}
