import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { m, useReducedMotion } from "motion/react";
import { Button } from "@ncku-hsulab/ui/button";
import { sectionSurface } from "@ncku-hsulab/ui/list";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  direction,
  linePath,
  type Box,
  type Flow,
  type MapGroup,
  type MapNode,
  type MapView,
} from "./map-model";

/** More labels than this are counted: 「+2」. */
const LABELS = 4;

/**
 * The map. Its machines are ordinary lists of buttons laid out by CSS, so it reads and tabs like a
 * list; the lines are measured from them and only drawn behind (hidden from screen readers).
 */
export function NetworkMap({
  view,
  flows,
  onOpen,
  onAdd,
}: {
  view: MapView;
  flows: ReadonlyMap<string, Flow[]>;
  onOpen: (id: string) => void;
  /** 加入這台電腦, while I have none. */
  onAdd: () => void;
}) {
  const { mine, sides, rest } = view;
  const canvas = useRef<HTMLDivElement>(null);
  const [focus, setFocus] = useState<string>();
  const lit = useMemo(() => sides.flatMap((side) => side.flatMap((group) => group.nodes)), [sides]);
  const boxes = useBoxes(canvas, view);
  const own = mine.some((node) => node.id === focus);
  /** What the focused machine is about: its own line, or every line of one of my computers. */
  const related = (node: MapNode) =>
    !focus || node.id === focus || (own && node.from.includes(focus));
  const reaches = (id: string) =>
    !focus || id === focus || own || (lit.find((n) => n.id === focus)?.from ?? []).includes(id);
  const point = (id?: string) => setFocus(id);
  const card = (node: MapNode) => (
    <LitMachine
      key={node.id}
      node={node}
      faded={!related(node)}
      onOpen={() => onOpen(node.id)}
      onPoint={point}
    />
  );
  return (
    <div className="@container">
      <div className={cn(sectionSurface, "px-3 pt-4 pb-5 @lg:px-6 @lg:pt-6")}>
        <div
          ref={canvas}
          className="relative isolate mx-auto grid max-w-[68rem] gap-y-6 @min-[44rem]:grid-cols-[minmax(0,1fr)_minmax(11rem,14rem)_minmax(0,1fr)] @min-[44rem]:items-center @min-[44rem]:gap-x-[clamp(3rem,9cqw,8rem)]"
        >
          {mine.length > 0 && (
            <Lines nodes={sides} flows={flows} boxes={boxes} related={related} focused={!!focus} />
          )}
          <section
            aria-label="我的電腦"
            data-map="hub"
            className="rounded-3xl bg-accent p-2 @min-[44rem]:col-start-2 @min-[44rem]:row-start-1"
          >
            <h2 className="px-2 pt-1 pb-2 text-[13px] leading-[1.4] font-medium text-accent-foreground">
              我的電腦
            </h2>
            {mine.length ? (
              <ul className="grid gap-1.5 @min-[26rem]:grid-cols-2 @min-[44rem]:grid-cols-1">
                {mine.map((node) => (
                  <li key={node.id}>
                    <MachineButton
                      node={node}
                      onOpen={() => onOpen(node.id)}
                      onPoint={point}
                      className={cn("w-full bg-card", !reaches(node.id) && "opacity-45")}
                    />
                  </li>
                ))}
              </ul>
            ) : (
              <Button className="w-full rounded-full" onClick={onAdd}>
                加入這台電腦
              </Button>
            )}
          </section>
          {sides.map((groups, side) => (
            <div
              key={side}
              className={cn(
                "grid content-center gap-5 pl-9 empty:hidden @min-[44rem]:row-start-1 @min-[44rem]:pl-0",
                side === 0 ? "@min-[44rem]:col-start-1" : "@min-[44rem]:col-start-3",
              )}
            >
              {groups.map((group) => (
                <section key={group.owner} aria-label={`${group.owner}，可以使用`}>
                  <GroupName>{group.owner}</GroupName>
                  <ul className="grid gap-2">{group.nodes.map(card)}</ul>
                </section>
              ))}
            </div>
          ))}
          {!lit.length && (
            <p className="text-center text-[13px] text-muted-foreground @min-[44rem]:col-start-2">
              還沒有可以使用的機器
            </p>
          )}
        </div>
        {rest.length > 0 && <Rest groups={rest} onOpen={onOpen} />}
      </div>
    </div>
  );
}

const GroupName = ({ children }: { children: string }) => (
  <h3 className="mb-1.5 truncate px-1 text-[13px] leading-[1.4] font-medium text-muted-foreground">
    {children}
  </h3>
);

const Presence = ({ online }: { online: boolean }) => (
  <span
    aria-hidden
    className={cn(
      "size-2 shrink-0 rounded-full",
      online ? "bg-success" : "border-[1.5px] border-muted-foreground/70",
    )}
  />
);

function MachineButton({
  node,
  onOpen,
  onPoint,
  className,
}: {
  node: MapNode;
  onOpen: () => void;
  onPoint: (id?: string) => void;
  className?: string;
}) {
  const { labels } = node;
  const more = labels.length - LABELS;
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={[
        node.name,
        node.online ? "線上" : "離線",
        labels.length && `可以使用 ${labels.join("、")}`,
      ]
        .filter(Boolean)
        .join("，")}
      onClick={onOpen}
      onPointerEnter={(event) => event.pointerType === "mouse" && onPoint(node.id)}
      onPointerLeave={() => onPoint()}
      onFocus={(event) => event.currentTarget.matches(":focus-visible") && onPoint(node.id)}
      onBlur={() => onPoint()}
      className={cn(
        "block min-h-12 rounded-2xl px-3 py-2.5 text-left transition-[background-color,opacity] duration-200 focus-inset motion-reduce:transition-none",
        className,
      )}
    >
      <span className="flex items-center gap-2">
        <Presence online={node.online} />
        <span
          className={cn(
            "min-w-0 truncate text-[15px] leading-[1.35] font-medium",
            !node.online && "text-muted-foreground",
          )}
        >
          {node.name}
        </span>
      </span>
      {labels.length > 0 && (
        <span className="mt-1.5 flex flex-wrap gap-1 pl-4">
          {labels.slice(0, LABELS).map((label) => (
            <Label key={label}>{label}</Label>
          ))}
          {more > 0 && <Label>{`+${more}`}</Label>}
        </span>
      )}
    </button>
  );
}

const Label = ({ children }: { children: string }) => (
  <span className="max-w-full truncate rounded-full bg-primary/9 px-2 text-[12px] leading-5 font-medium text-primary">
    {children}
  </span>
);

function LitMachine({
  node,
  faded,
  onOpen,
  onPoint,
}: {
  node: MapNode;
  faded: boolean;
  onOpen: () => void;
  onPoint: (id?: string) => void;
}) {
  return (
    <li data-map={node.id}>
      <MachineButton
        node={node}
        onOpen={onOpen}
        onPoint={onPoint}
        className={cn("w-full bg-muted hover:bg-accent", faded && "opacity-45")}
      />
    </li>
  );
}

/** Everyone else's machines: names in columns, quiet, each still one tap from 請求存取. */
function Rest({ groups, onOpen }: { groups: MapGroup[]; onOpen: (id: string) => void }) {
  return (
    <section aria-label="其他機器" className="mx-auto mt-10 max-w-[68rem]">
      <h2 className="mb-2 px-2 text-[13px] leading-[1.4] font-medium">其他機器</h2>
      <div className="columns-2 gap-x-4 @min-[36rem]:columns-3 @min-[52rem]:columns-4 @min-[66rem]:columns-5">
        {groups.map((group) => (
          <section
            key={group.owner}
            aria-label={group.owner}
            // A long group (the laboratory's) may run on into the next column.
            className={cn("pb-3", group.nodes.length <= 8 && "break-inside-avoid")}
          >
            <h3 className="truncate px-2 text-[12px] leading-6 font-medium break-after-avoid text-muted-foreground">
              {group.owner}
            </h3>
            <ul>
              {group.nodes.map((node) => (
                <li key={node.id} className="break-inside-avoid">
                  <button
                    type="button"
                    aria-haspopup="dialog"
                    aria-label={`${node.name}，${node.online ? "線上" : "離線"}`}
                    onClick={() => onOpen(node.id)}
                    className="flex min-h-11 w-full items-center gap-2 rounded-xl px-2 text-left text-[14px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-inset pointer-fine:min-h-8"
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        node.online
                          ? "bg-muted-foreground/60"
                          : "border border-muted-foreground/60",
                      )}
                    />
                    <span className="min-w-0 truncate">{node.name}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </section>
  );
}

/** Where the hub and the machines are in the canvas, again whenever the layout moves. */
function useBoxes(canvas: React.RefObject<HTMLDivElement | null>, view: MapView) {
  const [boxes, setBoxes] = useState<ReadonlyMap<string, Box>>(new Map());
  useLayoutEffect(() => {
    const root = canvas.current;
    if (!root) return;
    const read = () => {
      const base = root.getBoundingClientRect();
      const next = new Map<string, Box>();
      for (const el of root.querySelectorAll<HTMLElement>("[data-map]")) {
        const rect = el.getBoundingClientRect();
        next.set(el.dataset.map!, {
          left: rect.left - base.left,
          right: rect.right - base.left,
          top: rect.top - base.top,
          bottom: rect.bottom - base.top,
        });
      }
      setBoxes(next);
    };
    read();
    const observer = new ResizeObserver(read);
    observer.observe(root);
    for (const el of root.querySelectorAll("[data-map]")) observer.observe(el);
    return () => observer.disconnect();
  }, [canvas, view]);
  return boxes;
}

const quiet = "color-mix(in oklab, var(--primary) 30%, var(--card))";
const faint = "color-mix(in oklab, var(--primary) 10%, var(--card))";
const off = "color-mix(in oklab, var(--muted-foreground) 35%, var(--card))";

function Lines({
  nodes,
  flows,
  boxes,
  related,
  focused,
}: {
  nodes: MapView["sides"];
  flows: ReadonlyMap<string, Flow[]>;
  boxes: ReadonlyMap<string, Box>;
  related: (node: MapNode) => boolean;
  focused: boolean;
}) {
  const reduced = useReducedMotion();
  const hub = boxes.get("hub");
  if (!hub) return null;
  const lines = nodes.flatMap((side) => {
    const list = side.flatMap((group) => group.nodes);
    return list.flatMap((node, index) => {
      const box = boxes.get(node.id);
      return box && node.from.length ? [{ node, ...linePath(hub, box, index, list.length) }] : [];
    });
  });
  // What is pointed at is drawn last, over the trunk the others share.
  lines.sort((a, b) => Number(focused && related(a.node)) - Number(focused && related(b.node)));
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute inset-0 -z-10 size-full overflow-visible"
    >
      {lines.map(({ node, line, flow }) => {
        const on = focused && related(node);
        const moving = node.online ? direction(flows.get(node.id)) : 0;
        return (
          <g key={node.id}>
            <path
              d={line}
              fill="none"
              strokeLinecap="round"
              strokeWidth={on ? 2.25 : 1.75}
              strokeDasharray={node.online ? undefined : "2 6"}
              style={{
                stroke: on ? "var(--primary)" : focused ? faint : node.online ? quiet : off,
              }}
              className="transition-[stroke] duration-200 motion-reduce:transition-none"
            />
            {moving !== 0 && (!focused || on) && (
              <m.path
                d={flow}
                fill="none"
                strokeLinecap="round"
                strokeWidth={4.5}
                strokeDasharray="0.1 16"
                stroke="var(--primary)"
                initial={false}
                animate={reduced ? undefined : { strokeDashoffset: [0, -16.1 * moving] }}
                transition={{ duration: 1.1, ease: "linear", repeat: Infinity }}
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}
