import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { Check, Minus, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useFocusLayout } from "@/app/focus-layout";
import { FocusScreen } from "@/components/focus-screen";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { connections, kindName, picker } from "@/features/app-kinds/copy";
import { AppKindsHelpButton } from "@/features/app-kinds/help-dialog";
import { useCeremonyEscape } from "@/features/connect/lib/ceremony";
import { useMediaQuery } from "@/hooks/use-media-query";
import { cn } from "@/lib/utils";
import { kindMeta } from "./model";
import type { NewKind } from "./views";

/** How a new 自架服務 is reached, chosen here and carried into its 連線 step. */
export type RouteVia = "address" | "machine";

const ORDER: NewKind[] = ["bookmark", "sso", "route"];

/**
 * 新增應用 as a focus screen (2026-12-04): the three kinds as tiles, one stage that morphs
 * between them (what a visitor goes through), and a strip that compares what each protects,
 * so 自架服務's 單一登入 and more are visible at a glance. Labels only; 說明 explains.
 */
export function NewItemChooser({
  pick,
  routeBlocked,
  onCancel,
}: {
  pick: (kind: NewKind, via?: RouteVia) => void;
  /** Why a 自架服務 cannot be added yet (no domain or no way to connect), or null. */
  routeBlocked: string | null;
  /** The quiet exit (and Esc): back to the list. */
  onCancel?: () => void;
}) {
  useFocusLayout();
  useCeremonyEscape(onCancel, Boolean(onCancel));
  const phone = !useMediaQuery("(min-width: 640px)");
  const [kind, setKind] = useState<NewKind>("route");
  const [via, setVia] = useState<RouteVia>("address");
  const blocked = kind === "route" ? routeBlocked : null;
  const next = () => !blocked && pick(kind, kind === "route" ? via : undefined);

  const screen = (
    <FocusScreen
      data-focus-layout
      data-tour="app-new-type"
      className="fixed inset-0 z-40 flex flex-col overflow-y-auto overscroll-contain bg-background"
    >
      <header className="flex shrink-0 items-center gap-2 px-3 pt-[calc(0.5rem+env(safe-area-inset-top))] sm:px-6 sm:pt-5">
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label="取消"
            className="grid size-10 place-items-center rounded-full text-muted-foreground hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-5" aria-hidden />
          </button>
        )}
        <h1 className="flex-1 text-[17px] font-semibold sm:text-[22px]">新增應用</h1>
        <AppKindsHelpButton compact />
      </header>

      <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-4 px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:gap-5 sm:px-6">
        {phone ? (
          <Segmented
            label="要新增什麼"
            value={kind}
            onChange={setKind}
            className="w-full [&>button]:flex-1 [&>button]:justify-center"
            options={ORDER.map((value) => ({
              value,
              label: value === "sso" ? "單一登入" : kindName[value],
            }))}
          />
        ) : (
          <Tiles kind={kind} setKind={setKind} />
        )}

        <Stage
          kind={kind}
          via={via}
          setVia={setVia}
          blocked={blocked}
          onSwipe={(step) => {
            const index = ORDER.indexOf(kind) + step;
            if (index >= 0 && index < ORDER.length) setKind(ORDER[index]!);
          }}
        />

        {phone ? <KindChecks kind={kind} /> : <Compare kind={kind} setKind={setKind} />}

        <footer className="flex shrink-0 items-center gap-3">
          {blocked && <p className="min-w-0 flex-1 text-[13px] text-warning">{blocked}</p>}
          <Button
            data-tour="app-new-next"
            className={cn("h-11 px-6", phone ? "w-full" : "ml-auto")}
            disabled={Boolean(blocked)}
            onClick={next}
          >
            下一步
          </Button>
        </footer>
      </div>
    </FocusScreen>
  );
  // On the body, so the page's entering transform never moves this fixed layer (inline when
  // rendered without a document).
  return typeof document === "undefined" ? screen : createPortal(screen, document.body);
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
    <div role="radiogroup" aria-label="要新增什麼" className="grid shrink-0 grid-cols-3 gap-3">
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
              "relative flex items-center gap-3 rounded-2xl bg-card p-4 text-left transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
              on ? "text-foreground" : "text-muted-foreground hover:bg-muted/60",
            )}
          >
            {on && (
              <m.span
                layoutId="kind-tile"
                transition={{ type: "spring", duration: 0.3, bounce: 0.15 }}
                className="absolute inset-0 rounded-2xl ring-2 ring-primary"
              />
            )}
            <span
              className={cn(
                "grid size-10 shrink-0 place-items-center rounded-xl",
                on ? "bg-primary text-primary-foreground" : "bg-muted",
              )}
            >
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block text-[16px] font-semibold">{kindName[value]}</span>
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

// ── The stage ───────────────────────────────────────────────────────────────

type Point = { x: number; y: number };
type NodeSpec = {
  id: string;
  at: Point;
  label: string;
  sub?: string;
  /** The sub-label below 640 px, where the boxes are narrow: short enough never to truncate. */
  short?: string;
  tone?: "gate" | "muted";
};
type EdgeSpec = { id: string; from: string; to: string; dashed?: boolean; label?: string };
type Layout = { nodes: NodeSpec[]; edges: EdgeSpec[]; path: string[]; pause?: string };

/** Protections the 入口 adds, and where each applies on the stage. */
const SHIELDS: { id: string; label: string; node?: string; edge?: string; note: string }[] = [
  { id: "sso", label: "單一登入", edge: "check", node: "account", note: "入口要求登入" },
  { id: "roles", label: "角色", node: "gate", note: "限定角色" },
  { id: "externals", label: "外部人員", node: "visitor", note: "Email 驗證" },
  { id: "rules", label: "路徑規則", edge: "out", note: "/api 另設規則" },
  { id: "tokens", label: "路由存取權杖", edge: "in", note: "Bearer 權杖" },
];

function layoutOf(kind: NewKind, via: RouteVia): Layout {
  const visitor: NodeSpec = { id: "visitor", at: { x: 13, y: 55 }, label: "訪客" };
  if (kind === "bookmark")
    return {
      nodes: [
        visitor,
        { id: "app", at: { x: 82, y: 55 }, label: "網站", sub: "不經 HsuLab", short: "外部" },
      ],
      edges: [{ id: "in", from: "visitor", to: "app", label: "只是捷徑" }],
      path: ["visitor", "app"],
    };
  if (kind === "sso")
    return {
      nodes: [
        visitor,
        { id: "app", at: { x: 50, y: 55 }, label: "服務", sub: "自己檢查登入", short: "自己檢查" },
        { id: "account", at: { x: 86, y: 55 }, label: "HsuLab", sub: "帳號", tone: "muted" },
      ],
      edges: [
        { id: "in", from: "visitor", to: "app" },
        { id: "check", from: "app", to: "account", dashed: true, label: "確認身分" },
      ],
      path: ["visitor", "app", "account", "app"],
    };
  const machine = via === "machine";
  const relay: NodeSpec = {
    id: "relay",
    at: { x: 66, y: 96 },
    label: "中繼",
    sub: "HsuLab Connect",
    short: "relay",
    tone: "muted",
  };
  return {
    nodes: [
      visitor,
      // The same 帳號 box as 單一登入應用's, now consulted by the 入口 instead of the service.
      { id: "account", at: { x: 44, y: 4 }, label: "HsuLab", sub: "帳號", tone: "muted" },
      {
        id: "gate",
        at: { x: 44, y: 55 },
        label: "入口",
        sub: "名稱.apps.hsulab.net",
        short: "*.apps",
        tone: "gate",
      },
      ...(machine ? [relay] : []),
      {
        id: "app",
        at: { x: 86, y: 55 },
        label: machine ? "你的機器" : "你的服務",
        sub: machine ? "hsulabd" : "實驗室網路",
        short: machine ? "hsulabd" : "實驗室",
      },
    ],
    edges: [
      { id: "in", from: "visitor", to: "gate" },
      { id: "check", from: "gate", to: "account", dashed: true },
      ...(machine
        ? [
            { id: "out", from: "gate", to: "relay", dashed: true },
            { id: "out2", from: "relay", to: "app", dashed: true },
          ]
        : [{ id: "out", from: "gate", to: "app", label: "直接連線" }]),
    ],
    path: machine ? ["visitor", "gate", "relay", "app"] : ["visitor", "gate", "app"],
    pause: "gate",
  };
}

const spring = { type: "spring", duration: 0.32, bounce: 0.12 } as const;

/** Packets run only while the stage is on screen and the tab is visible. */
function useLive(ref: React.RefObject<HTMLElement | null>) {
  const [visible, setVisible] = useState(true);
  const [shown, setShown] = useState(
    () => typeof document === "undefined" || document.visibilityState === "visible",
  );
  useEffect(() => {
    const onChange = () => setShown(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", onChange);
    const node = ref.current;
    const observer =
      node && typeof IntersectionObserver === "function"
        ? new IntersectionObserver(([entry]) => setVisible(Boolean(entry?.isIntersecting)))
        : null;
    if (node) observer?.observe(node);
    return () => {
      document.removeEventListener("visibilitychange", onChange);
      observer?.disconnect();
    };
  }, [ref]);
  return visible && shown;
}

function Stage({
  kind,
  via,
  setVia,
  blocked,
  onSwipe,
}: {
  kind: NewKind;
  via: RouteVia;
  setVia: (via: RouteVia) => void;
  blocked: string | null;
  onSwipe: (step: number) => void;
}) {
  const reduced = Boolean(useReducedMotion());
  const phone = !useMediaQuery("(min-width: 640px)");
  const box = useRef<HTMLElement>(null);
  const live = useLive(box);
  const [shield, setShield] = useState<string | null>(null);
  const layout = layoutOf(kind, via);
  const at = (id: string) => layout.nodes.find((node) => node.id === id)!.at;
  const lit = kind === "route" ? SHIELDS.find((item) => item.id === shield) : undefined;
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const move = reduced ? { duration: 0 } : spring;
  // Through the relay, the 入口 → service hop is two lines: both light, the note sits on the
  // second (the first runs under the 入口's box).
  const litLine = (id: string) =>
    Boolean(lit?.edge) && (lit?.edge === id || (lit?.edge === "out" && id === "out2"));
  const noteOn = (id: string) =>
    litLine(id) && !(id === "out" && layout.edges.some((edge) => edge.id === "out2"));

  return (
    <section
      ref={box}
      aria-label={`${kindName[kind]}：訪客如何連到服務`}
      // Tours wait for this: 自架服務 through Connect is chosen.
      data-tour={kind === "route" && via === "machine" ? "app-new-via-machine" : undefined}
      className="relative flex min-h-[18rem] flex-1 touch-pan-y flex-col overflow-hidden rounded-3xl bg-card sm:min-h-[20rem]"
      onPointerDown={(event) => {
        if (event.pointerType === "touch") swipe.current = { x: event.clientX, y: event.clientY };
      }}
      onPointerUp={(event) => {
        const from = swipe.current;
        swipe.current = null;
        if (!from) return;
        const dx = event.clientX - from.x;
        if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(event.clientY - from.y) * 1.5)
          onSwipe(dx < 0 ? 1 : -1);
      }}
    >
      <div className="relative min-h-[16rem] flex-1">
        {/* The diagram's band: a box's half height clear of every edge, so none is cut. */}
        <div className="absolute inset-x-0 top-12 bottom-10 sm:top-14 sm:bottom-12">
          {/* Lines under the boxes, in a 100 × 100 box stretched to the band. */}
          <svg
            aria-hidden
            className="absolute inset-0 size-full"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
          >
            <AnimatePresence initial={false}>
              {layout.edges.map((edge) => {
                const from = at(edge.from);
                const to = at(edge.to);
                const on = litLine(edge.id);
                return (
                  <m.line
                    key={edge.id}
                    initial={reduced ? false : { opacity: 0 }}
                    animate={{ x1: from.x, y1: from.y, x2: to.x, y2: to.y, opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={move}
                    vectorEffect="non-scaling-stroke"
                    strokeWidth={on ? 3 : 1.5}
                    strokeDasharray={edge.dashed ? "6 5" : undefined}
                    className={cn(
                      "transition-[stroke,stroke-width]",
                      on
                        ? "stroke-primary"
                        : kind === "bookmark"
                          ? "stroke-muted-foreground/30"
                          : "stroke-muted-foreground/45",
                    )}
                  />
                );
              })}
            </AnimatePresence>
          </svg>

          {/* Edge labels at their middles. */}
          <AnimatePresence initial={false}>
            {layout.edges.map((edge) => {
              const from = at(edge.from);
              const to = at(edge.to);
              const highlighted = noteOn(edge.id);
              const note = highlighted ? lit?.note : edge.label;
              if (!note) return null;
              return (
                <m.span
                  key={`label-${edge.id}`}
                  aria-hidden
                  initial={reduced ? false : { opacity: 0 }}
                  animate={{
                    left: `${(from.x + to.x) / 2}%`,
                    top: `${(from.y + to.y) / 2}%`,
                    opacity: 1,
                  }}
                  exit={{ opacity: 0 }}
                  transition={move}
                  className={cn(
                    "absolute z-[15] -translate-x-1/2 -translate-y-[170%] rounded-full px-2 py-0.5 text-[11px] whitespace-nowrap sm:text-[12px]",
                    highlighted
                      ? "bg-primary text-primary-foreground"
                      : kind === "bookmark"
                        ? "bg-muted text-muted-foreground"
                        : "bg-card text-muted-foreground",
                  )}
                >
                  {note}
                </m.span>
              );
            })}
          </AnimatePresence>

          {/* The boxes: the same element moves between kinds (`app` is 網站, 服務 or 你的服務). */}
          <AnimatePresence initial={false}>
            {layout.nodes.map((node) => {
              const on = lit?.node === node.id;
              const sub =
                on && !lit?.edge ? lit?.note : phone ? (node.short ?? node.sub) : node.sub;
              return (
                <m.div
                  key={node.id}
                  initial={reduced ? false : { opacity: 0, scale: 0.85 }}
                  animate={{ left: `${node.at.x}%`, top: `${node.at.y}%`, opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={move}
                  className={cn(
                    "absolute z-10 flex w-[4.75rem] -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-2xl border px-2 py-2 text-center transition-shadow sm:w-36 sm:py-3 lg:w-44 lg:py-4",
                    node.tone === "gate"
                      ? "border-primary bg-[color-mix(in_oklab,var(--color-primary)_10%,var(--color-background))]"
                      : node.tone === "muted"
                        ? "border-transparent bg-muted"
                        : "border-border bg-background",
                    on && "ring-2 ring-primary",
                  )}
                >
                  {node.tone === "gate" && (
                    <ShieldCheck
                      className="absolute -top-2.5 -right-2.5 size-6 rounded-full bg-primary p-1 text-primary-foreground ring-2 ring-card"
                      aria-hidden
                    />
                  )}
                  <span className="text-[13px] font-semibold sm:text-[15px] lg:text-[17px]">
                    {node.id === "visitor" && on ? "外部人員" : node.label}
                  </span>
                  {sub && (
                    <span
                      className={cn(
                        "max-w-full text-[10px] leading-tight break-words sm:truncate sm:text-[12px] lg:text-[13px]",
                        on ? "text-primary" : "text-muted-foreground",
                      )}
                    >
                      {sub}
                    </span>
                  )}
                </m.div>
              );
            })}
          </AnimatePresence>

          {/* One packet from the visitor to the service; it waits at the 入口's shield. */}
          {!reduced && live && (
            <Packet
              key={`${kind}-${via}`}
              points={layout.path.map(at)}
              pause={layout.pause ? layout.path.indexOf(layout.pause) : -1}
            />
          )}
        </div>

        {kind === "route" && !blocked && (
          <div className="absolute top-3 right-3 z-20 max-sm:hidden" data-tour="app-new-via">
            <Segmented
              label="連線方式"
              value={via}
              onChange={setVia}
              options={[
                { value: "address", label: connections.address.name },
                { value: "machine", label: "Connect" },
              ]}
            />
          </div>
        )}
      </div>

      {kind === "route" && !blocked && (
        // Phones: the 連線 choice sits under the picture (its corner is the diagram's there).
        <div className="relative z-20 flex justify-center pb-2 sm:hidden" data-tour="app-new-via">
          <Segmented
            label="連線方式"
            value={via}
            onChange={setVia}
            options={[
              { value: "address", label: connections.address.name },
              { value: "machine", label: "Connect" },
            ]}
          />
        </div>
      )}
      <AnimatePresence initial={false} mode="wait">
        {kind === "route" && (
          <m.div
            key="shields"
            initial={reduced ? false : { opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={move}
            role="group"
            aria-label="入口的保護"
            // One line: scrolls sideways on narrow phones, never wraps and never scrolls down.
            className="relative z-20 overflow-x-auto overflow-y-hidden overscroll-x-contain px-3 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            onMouseLeave={() => setShield(null)}
          >
            <div className="mx-auto flex w-max items-center gap-1 sm:gap-1.5">
              <ShieldCheck
                className="mr-0.5 size-4 shrink-0 text-primary max-sm:hidden"
                aria-hidden
              />
              {SHIELDS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={shield === item.id}
                  onMouseEnter={() => setShield(item.id)}
                  onFocus={() => setShield(item.id)}
                  onBlur={() => setShield(null)}
                  onClick={() => setShield((current) => (current === item.id ? null : item.id))}
                  className={cn(
                    "shrink-0 rounded-full px-1.5 py-1 text-[12px] whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none sm:px-2.5 sm:text-[13px]",
                    shield === item.id
                      ? "bg-primary text-primary-foreground"
                      : "bg-primary/10 text-foreground hover:bg-primary/20",
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </m.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/**
 * The packet: visitor → … → service along the lines, under the boxes. Where the 入口 checks
 * (`pause`), it waits just in front of it, then goes on; then a rest before the next run.
 */
function Packet({ points, pause }: { points: Point[]; pause: number }) {
  const frames =
    pause > 0
      ? [
          ...points.slice(0, pause),
          { x: points[pause]!.x - 9, y: points[pause]!.y },
          { x: points[pause]!.x - 9, y: points[pause]!.y },
          ...points.slice(pause),
        ]
      : points;
  const legs = frames.length - 1;
  const times = frames.map((_, index) => index / legs);
  return (
    <m.span
      aria-hidden
      className="absolute z-[5] size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_0_4px] shadow-primary/20"
      initial={{ left: `${frames[0]!.x}%`, top: `${frames[0]!.y}%` }}
      animate={{
        left: frames.map((point) => `${point.x}%`),
        top: frames.map((point) => `${point.y}%`),
      }}
      transition={{
        duration: 0.8 + legs * 0.45,
        times,
        ease: "easeInOut",
        repeat: Infinity,
        repeatDelay: 0.9,
      }}
    />
  );
}

// ── What each kind protects ──────────────────────────────────────────────────

type Cell = true | false | string;
const ROWS: { label: string; cells: Record<NewKind, Cell> }[] = [
  { label: "顯示在目錄", cells: { bookmark: true, sso: true, route: true } },
  { label: "單一登入", cells: { bookmark: false, sso: "服務自己檢查", route: "入口強制" } },
  { label: "角色／外部人員", cells: { bookmark: false, sso: false, route: true } },
  { label: "路徑規則・權杖", cells: { bookmark: false, sso: false, route: true } },
];

function CellMark({ cell }: { cell: Cell }): ReactNode {
  if (cell === true) return <Check className="mx-auto size-4 text-success" aria-label="有" />;
  if (cell === false)
    return <Minus className="mx-auto size-4 text-muted-foreground/60" aria-label="沒有" />;
  return <span className="text-[13px]">{cell}</span>;
}

/** Desktop: the three kinds side by side; the chosen one's column stands out. */
function Compare({ kind, setKind }: { kind: NewKind; setKind: (kind: NewKind) => void }) {
  return (
    <table className="w-full shrink-0 table-fixed border-separate border-spacing-0 overflow-hidden rounded-2xl bg-card text-center text-[14px]">
      <caption className="sr-only">三種應用的保護</caption>
      <thead>
        <tr>
          <th scope="col" className="w-[28%]" />
          {ORDER.map((value) => (
            <th
              key={value}
              scope="col"
              className={cn(
                "cursor-pointer px-3 pt-3 pb-2 font-semibold transition-opacity",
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
                  "px-3 py-2 transition-opacity",
                  index > 0 && "border-t border-border/70",
                  value === kind ? "bg-primary/8 font-medium" : "opacity-45",
                  index === ROWS.length - 1 && "pb-3",
                )}
              >
                <CellMark cell={row.cells[value]} />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Phone: the chosen kind's rows only. */
function KindChecks({ kind }: { kind: NewKind }) {
  return (
    <ul className="shrink-0 overflow-hidden rounded-2xl bg-card text-[14px]">
      {ROWS.map((row, index) => (
        <li
          key={row.label}
          className={cn(
            "flex items-center justify-between gap-3 px-4 py-2.5",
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
