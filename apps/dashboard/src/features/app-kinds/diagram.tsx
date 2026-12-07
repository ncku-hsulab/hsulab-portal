import { m, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import { cn } from "@ncku-hsulab/ui/lib/utils";

/**
 * A small explanatory diagram: boxes, the lines between them, and phases that light a path in
 * turn while a dot travels along it. Inline SVG in the page's colours, so it follows the theme.
 *
 * With reduced motion nothing moves: every line is drawn and the phases are a numbered list
 * under it. Screen readers get the list in both cases (the SVG is decorative).
 */
export type DiagramNode = {
  id: string;
  /** Centre, in a 320 × `height` box. */
  x: number;
  y: number;
  label: string;
  sub?: string;
  /** Wider or narrower than the default 92. */
  width?: number;
  tone?: "default" | "accent" | "muted" | "good";
  /** A small badge on the top edge (e.g. 「單一登入」). */
  badge?: string;
};

export type DiagramEdge = {
  id: string;
  from: string;
  to: string;
  dashed?: boolean;
  /** A short label at the middle. */
  label?: string;
  /** Bend the line up (negative) or down (positive) by this much at its middle. */
  bend?: number;
};

export type DiagramPhase = {
  /** The edges the dot runs along, in order. */
  path: string[];
  /** Nodes to highlight. */
  nodes?: string[];
  /** One line under the diagram while this phase runs. */
  note: string;
  /** The edge (if any) where the dot is stopped, drawn with a ✕. */
  blocked?: string;
};

const NODE_HEIGHT = 40;
const STEP_MS = 2600;

function geometry(nodes: DiagramNode[], edge: DiagramEdge) {
  const from = nodes.find((node) => node.id === edge.from)!;
  const to = nodes.find((node) => node.id === edge.to)!;
  // Leave each box from its side facing the other one.
  const horizontal = Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
  const half = (node: DiagramNode) => (horizontal ? (node.width ?? 92) / 2 : NODE_HEIGHT / 2);
  const sign = horizontal ? Math.sign(to.x - from.x) : Math.sign(to.y - from.y);
  const start = horizontal
    ? { x: from.x + sign * half(from), y: from.y }
    : { x: from.x, y: from.y + sign * half(from) };
  const end = horizontal
    ? { x: to.x - sign * half(to), y: to.y }
    : { x: to.x, y: to.y - sign * half(to) };
  const bend = edge.bend ?? 0;
  const control = {
    x: (start.x + end.x) / 2 + (horizontal ? 0 : bend),
    y: (start.y + end.y) / 2 + (horizontal ? bend : 0),
  };
  const d = `M ${start.x} ${start.y} Q ${control.x} ${control.y} ${end.x} ${end.y}`;
  // The middle of a quadratic curve.
  const mid = {
    x: 0.25 * start.x + 0.5 * control.x + 0.25 * end.x,
    y: 0.25 * start.y + 0.5 * control.y + 0.25 * end.y,
  };
  const at = (t: number) => ({
    x: (1 - t) ** 2 * start.x + 2 * (1 - t) * t * control.x + t ** 2 * end.x,
    y: (1 - t) ** 2 * start.y + 2 * (1 - t) * t * control.y + t ** 2 * end.y,
  });
  return { d, mid, at };
}

const toneClass: Record<NonNullable<DiagramNode["tone"]>, string> = {
  default: "fill-card stroke-border",
  accent: "fill-card stroke-primary",
  muted: "fill-muted stroke-transparent",
  good: "fill-success-soft stroke-success",
};

export function Diagram({
  nodes,
  edges,
  phases,
  height = 140,
  label,
  className,
  bare = false,
  active = true,
}: {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  phases: DiagramPhase[];
  height?: number;
  /** What the diagram shows, for screen readers. */
  label: string;
  className?: string;
  /** The picture alone: the phase notes and dots are for screen readers only. */
  bare?: boolean;
  /**
   * false: still on the first phase, without the dot (a page that is passing by). Re-key the
   * diagram when this changes, so it starts again from the first phase when it turns true.
   */
  active?: boolean;
}) {
  const reduced = useReducedMotion() ?? false;
  const [phase, setPhase] = useState(0);
  const [paused, setPaused] = useState(false);
  const arrow = useId().replace(/:/g, "");
  useEffect(() => {
    if (reduced || paused || !active || phases.length < 2) return;
    const timer = window.setInterval(
      () => setPhase((current) => (current + 1) % phases.length),
      STEP_MS,
    );
    return () => window.clearInterval(timer);
  }, [reduced, paused, active, phases.length]);

  const current = phases[phase] ?? phases[0]!;
  const lit = new Set(reduced ? edges.map((edge) => edge.id) : current.path);
  const litNodes = new Set(reduced ? [] : (current.nodes ?? []));
  // The dot's track: the phase's edges one after another, sampled along each curve.
  const track =
    reduced || !active
      ? []
      : current.path.flatMap((id, index) => {
          const edge = edges.find((item) => item.id === id);
          if (!edge) return [];
          const { at } = geometry(nodes, edge);
          const stop = current.blocked === id ? 0.5 : 1;
          const samples = [0, 0.25, 0.5, 0.75, 1].filter((t) => t <= stop).map((t) => at(t));
          return index === 0 ? samples : samples.slice(1);
        });

  return (
    <figure
      // Drawn for a phone's width: wider screens keep it at that size instead of enlarging it.
      className={cn("my-3 max-w-[30rem]", className)}
      onPointerEnter={() => setPaused(true)}
      onPointerLeave={() => setPaused(false)}
    >
      <svg
        viewBox={`0 0 320 ${height}`}
        className="h-auto w-full overflow-visible text-foreground"
        aria-hidden
      >
        <defs>
          <marker
            id={arrow}
            viewBox="0 0 8 8"
            refX="7"
            refY="4"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0 0 L8 4 L0 8 z" className="fill-muted-foreground/60" />
          </marker>
        </defs>
        {edges.map((edge) => {
          const { d, mid } = geometry(nodes, edge);
          const on = lit.has(edge.id);
          const blocked = !reduced && current.blocked === edge.id;
          return (
            <g key={edge.id}>
              <path
                d={d}
                fill="none"
                markerEnd={`url(#${arrow})`}
                strokeWidth={on ? 1.75 : 1.25}
                strokeDasharray={edge.dashed ? "4 4" : undefined}
                className={cn(
                  "transition-[stroke] duration-300 motion-reduce:transition-none",
                  blocked ? "stroke-destructive" : on ? "stroke-primary" : "stroke-border",
                )}
              />
              {edge.label && (
                <text
                  x={mid.x}
                  y={mid.y - 6}
                  textAnchor="middle"
                  // A halo in the page colour keeps the label readable over its line.
                  className="fill-muted-foreground stroke-background text-[9.5px] [paint-order:stroke] [stroke-linejoin:round] [stroke-width:3px]"
                >
                  {edge.label}
                </text>
              )}
              {blocked && (
                <text
                  x={mid.x}
                  y={mid.y + 4}
                  textAnchor="middle"
                  className="fill-destructive text-[13px] font-semibold"
                >
                  ✕
                </text>
              )}
            </g>
          );
        })}
        {nodes.map((node) => {
          const width = node.width ?? 92;
          const lift = litNodes.has(node.id);
          return (
            <g key={node.id}>
              <rect
                x={node.x - width / 2}
                y={node.y - NODE_HEIGHT / 2}
                width={width}
                height={NODE_HEIGHT}
                rx={10}
                strokeWidth={lift ? 1.75 : 1}
                className={cn(
                  "transition-[stroke] duration-300 motion-reduce:transition-none",
                  toneClass[node.tone ?? "default"],
                  lift && "stroke-primary",
                )}
              />
              <text
                x={node.x}
                y={node.sub ? node.y - 3 : node.y + 4}
                textAnchor="middle"
                className="fill-foreground text-[11.5px] font-medium"
              >
                {node.label}
              </text>
              {node.sub && (
                <text
                  x={node.x}
                  y={node.y + 11}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[9.5px]"
                >
                  {node.sub}
                </text>
              )}
              {node.badge && (
                <g>
                  <rect
                    x={node.x - node.badge.length * 5 - 6}
                    y={node.y - NODE_HEIGHT / 2 - 8}
                    width={node.badge.length * 10 + 12}
                    height={15}
                    rx={7.5}
                    className="fill-primary"
                  />
                  <text
                    x={node.x}
                    y={node.y - NODE_HEIGHT / 2 + 3}
                    textAnchor="middle"
                    className="fill-primary-foreground text-[9.5px] font-medium"
                  >
                    {node.badge}
                  </text>
                </g>
              )}
            </g>
          );
        })}
        {track.length > 1 && (
          <m.circle
            key={phase}
            r={4.5}
            className="fill-primary"
            initial={{ cx: track[0]!.x, cy: track[0]!.y, opacity: 0 }}
            animate={{
              cx: track.map((point) => point.x),
              cy: track.map((point) => point.y),
              opacity: [0, 1, ...track.slice(2).map(() => 1)],
            }}
            transition={{ duration: (STEP_MS / 1000) * 0.7, ease: "easeInOut" }}
          />
        )}
      </svg>
      <figcaption className="sr-only">{label}</figcaption>
      {bare ? (
        <ol className="sr-only">
          {phases.map((item) => (
            <li key={item.note}>{item.note}</li>
          ))}
        </ol>
      ) : reduced || phases.length === 1 ? (
        <ol className="mt-2 grid gap-1 text-[13px] text-muted-foreground">
          {phases.map((item, index) => (
            <li key={item.note} className="flex gap-2">
              {phases.length > 1 && <span className="tabular-nums">{index + 1}.</span>}
              {item.note}
            </li>
          ))}
        </ol>
      ) : (
        <>
          {/* The phase's line; the full list is for screen readers. */}
          <p
            aria-hidden
            className="mt-2 flex min-h-[2lh] items-start gap-2 text-[13px] text-muted-foreground"
          >
            <span className="shrink-0 whitespace-nowrap tabular-nums">
              {phase + 1}/{phases.length}
            </span>
            {current.note}
          </p>
          <ol className="sr-only">
            {phases.map((item) => (
              <li key={item.note}>{item.note}</li>
            ))}
          </ol>
          <div className="mt-1 flex gap-1.5" role="group" aria-label="步驟">
            {phases.map((item, index) => (
              <button
                key={item.note}
                type="button"
                aria-label={`第 ${index + 1} 步`}
                aria-pressed={index === phase}
                onClick={() => {
                  setPhase(index);
                  setPaused(true);
                }}
                className="grid size-8 place-items-center rounded-full focus-inset"
              >
                <span
                  className={cn(
                    "block h-1.5 rounded-full transition-all",
                    index === phase ? "w-4 bg-primary" : "w-1.5 bg-muted-foreground/40",
                  )}
                />
              </button>
            ))}
          </div>
        </>
      )}
    </figure>
  );
}
