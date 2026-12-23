import { useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Globe, Laptop, Server, SquareTerminal } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { Button } from "@ncku-hsulab/ui/button";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  arrange,
  pairKey,
  type Connection,
  type MapNode,
  type Pair,
  type Position,
} from "./map-model";

const icons = { LAB: Server, PERSONAL: Laptop, GATEWAY: Globe, TERMINAL: SquareTerminal };
// Lines end this far from a bank, where the machine's port dot sits.
const inset = 7;

// Every line stays in the space between banks, never beneath a machine label. Two machines in
// the same bank are joined by a shallow bracket, so a long hop cannot sweep across the middle.
function curve(a: Position, b: Position, width: number) {
  const x = (p: Position) => (p.right ? width - inset : inset);
  if (a.right !== b.right) {
    const mid = width / 2;
    return `M${x(a)},${a.y} C${mid},${a.y} ${mid},${b.y} ${x(b)},${b.y}`;
  }
  const bend = Math.min(width * 0.3, 18 + Math.abs(a.y - b.y) * 0.12);
  const control = a.right ? width - inset - bend : inset + bend;
  return `M${x(a)},${a.y} C${control},${a.y} ${control},${b.y} ${x(b)},${b.y}`;
}

// Draw in real pixels. A stretched viewBox would distort arrowheads and dots.
function useWidth() {
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setWidth(el.getBoundingClientRect().width);
    read();
    const observer = new ResizeObserver(read);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Bytes are moving on this pair now, and which way the larger share goes. */
function flow(pair: Connection) {
  const forward = Math.max(pair.sent?.txBps ?? 0, pair.received?.rxBps ?? 0);
  const back = Math.max(pair.sent?.rxBps ?? 0, pair.received?.txBps ?? 0);
  return forward || back ? (forward >= back ? 1 : -1) : 0;
}

type DrawingProps = {
  nodes: MapNode[];
  connections: Map<string, Connection>;
  from?: string;
  to?: string;
  pinned?: string;
  onNode: (id: string) => void;
  onPair: (pair: Pair) => void;
  onPreview: (pair?: Pair) => void;
};

export function MapDrawing({
  nodes,
  connections,
  from,
  to,
  pinned,
  onNode,
  onPair,
  onPreview,
}: DrawingProps) {
  const marker = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const reduced = useReducedMotion();
  const [svg, width] = useWidth();
  const [pointed, setPointed] = useState<string>();
  const { points, height } = useMemo(() => arrange(nodes), [nodes]);
  const selected = from && to ? pairKey(from, to) : null;
  // One machine is in focus at a time: the pointed one, else the chosen source. Its lines carry
  // the eye; everything unrelated steps back instead of every rule competing at once.
  const focus = selected ? undefined : (pointed ?? from);
  const related = useMemo(() => {
    const ids = new Set<string>();
    for (const [id, pair] of connections) {
      if (selected ? selected === id : focus === pair.from || focus === pair.to) {
        ids.add(pair.from);
        ids.add(pair.to);
      }
    }
    for (const id of [from, to, focus]) if (id) ids.add(id);
    return ids;
  }, [connections, selected, focus, from, to]);
  const quiet = !selected && !focus;
  const linked = useMemo(() => {
    const ids = new Set<string>();
    for (const pair of connections.values()) {
      ids.add(pair.from);
      ids.add(pair.to);
    }
    return ids;
  }, [connections]);
  const spring = reduced
    ? { duration: 0 }
    : ({ type: "spring", stiffness: 450, damping: 38 } as const);
  return (
    <div
      className="relative isolate mx-2 my-3 @lg:mx-5"
      style={{ height, "--bank": "clamp(0px, 38%, 16rem)" } as CSSProperties}
    >
      <svg
        ref={svg}
        className="absolute inset-y-0 left-[var(--bank)] h-full w-[calc(100%-2*var(--bank))] overflow-visible"
        aria-label="機器之間的連線與流量"
      >
        <defs>
          {["quiet", "active"].map((tone) => (
            <marker
              id={marker + tone}
              key={tone}
              viewBox="0 0 8 8"
              refX="6.5"
              refY="4"
              markerWidth="8"
              markerHeight="8"
              markerUnits="userSpaceOnUse"
              orient="auto-start-reverse"
            >
              <path
                d="M2 1.2L6.2 4L2 6.8"
                fill="none"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                stroke={tone === "active" ? "var(--primary)" : "var(--muted-foreground)"}
              />
            </marker>
          ))}
        </defs>
        {width > 0 &&
          [...connections.entries()].map(([id, pair]) => {
            const a = points.get(pair.from),
              b = points.get(pair.to);
            if (!a || !b) return null;
            const active = selected ? selected === id : focus === pair.from || focus === pair.to;
            const d = curve(a, b, width);
            const moving = flow(pair);
            // Direction is only legible on the few lines in focus. At rest a line says "these
            // two are connected"; arrowheads on every rule are what made the map noisy.
            const arrow = active ? `url(#${marker}active)` : undefined;
            const label = [a.node.name, b.node.name].join(" 與 ") + " 的連線與流量";
            return (
              <g
                key={id}
                // SVG has no native button. The path supports focus, Enter and Space.
                // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role
                role="button"
                aria-label={label}
                aria-pressed={pinned === id}
                tabIndex={0}
                className="group cursor-pointer outline-none"
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") onPreview(pair);
                }}
                onPointerLeave={() => onPreview()}
                onFocus={() => onPreview(pair)}
                onBlur={() => onPreview()}
                onClick={() => onPair(pair)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onPair(pair);
                  }
                  if (e.key === "Escape") onPreview();
                }}
              >
                <path
                  d={d}
                  fill="none"
                  stroke="transparent"
                  strokeWidth={20}
                  className="group-focus-visible:stroke-ring/20"
                />
                <m.path
                  d={d}
                  fill="none"
                  pointerEvents="none"
                  strokeLinecap="round"
                  initial={false}
                  animate={{
                    opacity: active ? 1 : quiet ? 0.32 : 0.1,
                    strokeWidth: active ? (selected ? 2.25 : 1.75) : 1,
                  }}
                  transition={spring}
                  stroke={active ? "var(--primary)" : "var(--muted-foreground)"}
                  markerStart={pair.reverse.length ? arrow : undefined}
                  markerEnd={pair.forward.length ? arrow : undefined}
                />
                {moving !== 0 && (
                  <m.path
                    d={d}
                    fill="none"
                    pointerEvents="none"
                    strokeLinecap="round"
                    strokeWidth={active ? 3.5 : 3}
                    strokeDasharray="0.1 11"
                    stroke="var(--primary)"
                    initial={false}
                    animate={
                      reduced
                        ? { opacity: quiet || active ? 0.9 : 0.25 }
                        : {
                            opacity: quiet || active ? 0.9 : 0.25,
                            strokeDashoffset: [0, -11.1 * moving],
                          }
                    }
                    transition={
                      reduced
                        ? { duration: 0 }
                        : {
                            opacity: spring,
                            strokeDashoffset: { duration: 0.9, ease: "linear", repeat: Infinity },
                          }
                    }
                  />
                )}
              </g>
            );
          })}
        {width > 0 &&
          [...points.values()].map(({ node, right, y }) =>
            linked.has(node.id) ? (
              <circle
                key={node.id}
                cx={right ? width - inset : inset}
                cy={y}
                r={2.75}
                pointerEvents="none"
                className={cn(
                  "transition-[fill,opacity] duration-200 motion-reduce:transition-none",
                  quiet || !related.has(node.id) ? "fill-muted-foreground/45" : "fill-primary",
                  !quiet && !related.has(node.id) && "opacity-30",
                )}
              />
            ) : null,
          )}
      </svg>
      {[...points.values()].map(({ node, right, y, label }) => {
        const Icon = icons[node.kind];
        const active = node.id === from || node.id === to;
        const meta =
          node.address ??
          (node.kind === "GATEWAY" ? "HTTPS" : node.kind === "TERMINAL" ? "SSH" : "尚無位址");
        return (
          <div
            key={node.id}
            className={cn(
              "absolute w-[var(--bank)] transition-opacity duration-200 motion-reduce:transition-none",
              right ? "right-0" : "left-0",
              !quiet && !related.has(node.id) && "opacity-45",
            )}
            style={{ top: y - 32 }}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") setPointed(node.id);
            }}
            onPointerLeave={() => setPointed(undefined)}
          >
            {label && (
              <p
                className="absolute -top-7 max-w-full truncate px-2 text-[13px] leading-6 font-medium text-muted-foreground"
                title={label}
              >
                {label}
              </p>
            )}
            <Button
              variant="ghost"
              type="button"
              title={node.name}
              aria-label={`${node.name}，${meta}，${node.online ? "線上" : "離線"}`}
              aria-pressed={active}
              onClick={() => onNode(node.id)}
              className={cn(
                "h-16 w-full justify-start gap-2 rounded-xl bg-muted px-2 text-left hover:bg-accent @lg:px-3",
                active &&
                  "bg-primary/10 text-primary ring-1 ring-primary/65 ring-inset hover:bg-primary/15",
              )}
            >
              <Icon className="hidden size-5 @lg:block" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5">
                  <span
                    aria-hidden
                    className={cn(
                      "size-1.5 shrink-0 rounded-full",
                      node.online ? "bg-success" : "border border-muted-foreground",
                    )}
                  />
                  <span className="truncate">{node.name}</span>
                </span>
                <span
                  className={cn(
                    "mt-0.5 block truncate text-xs font-normal text-muted-foreground tabular-nums @lg:text-[13px]",
                    node.address && "font-mono",
                  )}
                >
                  {meta}
                </span>
              </span>
            </Button>
          </div>
        );
      })}
    </div>
  );
}
