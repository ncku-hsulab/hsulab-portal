import { useId, useMemo, type CSSProperties } from "react";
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
const diagramWidth = 200;

// All curves stay in the space between banks, never beneath a machine label.
function curve(a: Position, b: Position) {
  const x = (p: Position) => (p.right ? diagramWidth - 8 : 8);
  const same = a.right === b.right;
  const bend = same ? Math.min(120, 42 + Math.abs(a.y - b.y) / 4) : diagramWidth / 2;
  const control = (p: Position) => (p.right ? diagramWidth - bend : bend);
  return `M${x(a)},${a.y} C${control(a)},${a.y} ${control(b)},${b.y} ${x(b)},${b.y}`;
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
  const { points, height } = useMemo(() => arrange(nodes), [nodes]);
  const selected = from && to ? pairKey(from, to) : null;
  return (
    <div
      className="relative isolate mx-2 my-3 @lg:mx-5"
      style={
        {
          height,
          "--bank": "clamp(0px, 38%, 16rem)",
          backgroundImage:
            "radial-gradient(circle, color-mix(in srgb, var(--muted-foreground) 18%, transparent) 0.85px, transparent 1px)",
          backgroundSize: "16px 16px",
        } as CSSProperties
      }
    >
      <svg
        className="absolute inset-y-0 left-[var(--bank)] h-full w-[calc(100%-2*var(--bank))] overflow-visible"
        viewBox={`0 0 ${diagramWidth} ${height}`}
        preserveAspectRatio="none"
        aria-label="授權與流量"
      >
        <defs>
          {["quiet", "active"].map((tone) => (
            <marker
              id={marker + tone}
              key={tone}
              viewBox="0 0 12 12"
              refX="10"
              refY="6"
              markerWidth="10"
              markerHeight="10"
              markerUnits="userSpaceOnUse"
              orient="auto-start-reverse"
            >
              <path
                d="M1 1L11 6L1 11Z"
                fill={tone === "active" ? "var(--primary)" : "var(--muted-foreground)"}
              />
            </marker>
          ))}
        </defs>
        {[...connections.entries()].map(([id, pair]) => {
          const a = points.get(pair.from),
            b = points.get(pair.to);
          if (!a || !b) return null;
          const active = selected ? selected === id : from === pair.from || from === pair.to;
          const arrow = `url(#${marker}${active ? "active" : "quiet"})`;
          const d = curve(a, b);
          const measured = pair.sent || pair.received;
          const label = [a.node.name, b.node.name].join(" 與 ") + " 的權限與流量";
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
                strokeWidth={24}
                vectorEffect="non-scaling-stroke"
                className="group-focus-visible:stroke-ring/20"
              />
              <m.path
                d={d}
                fill="none"
                vectorEffect="non-scaling-stroke"
                pointerEvents="none"
                initial={false}
                animate={{
                  opacity: active ? 1 : selected ? 0.35 : 0.7,
                  strokeWidth: active ? 2.5 : 1.5,
                }}
                transition={
                  reduced ? { duration: 0 } : { type: "spring", stiffness: 450, damping: 38 }
                }
                stroke={active ? "var(--primary)" : "var(--muted-foreground)"}
                strokeDasharray={measured ? undefined : "5 4"}
                markerStart={pair.reverse.length ? arrow : undefined}
                markerEnd={pair.forward.length ? arrow : undefined}
              />
            </g>
          );
        })}
      </svg>
      {[...points.values()].map(({ node, right, y, label }) => {
        const Icon = icons[node.kind];
        const active = node.id === from || node.id === to;
        const meta =
          node.address ??
          (node.kind === "GATEWAY" ? "對外網址" : node.kind === "TERMINAL" ? "SSH" : "尚無位址");
        return (
          <div
            key={node.id}
            className={cn("absolute w-[var(--bank)]", right ? "right-0" : "left-0")}
            style={{ top: y - 32 }}
          >
            {label && (
              <p
                className="absolute -top-7 max-w-full truncate rounded bg-card px-2 text-[13px] leading-6 font-medium text-muted-foreground"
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
