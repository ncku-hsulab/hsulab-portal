import {
  Globe,
  KeyRound,
  Laptop,
  RadioTower,
  Server,
  ShieldCheck,
  SquareArrowOutUpRight,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { kindName } from "./copy";
import { sceneOf, type Point, type RouteVia, type Scene, type SceneNode } from "./kind-scenes";

/**
 * The 新增應用 picture: what a visitor goes through for each kind, and for 自架服務 where the
 * service has to be (the 實驗室內網 boundary). One picture morphs between the choices:
 *
 * - every part enters at its own place (only opacity and scale animate in): a part that mounts
 *   without its position would glide in from the band's corner;
 * - parts shared by two scenes stay, or glide to their new place;
 * - new lines draw from their source (the machine's line from the machine, which connects out);
 * - a dot walks the path once the scene has settled.
 *
 * Under reduced motion every change is immediate and the dot is gone. HTML boxes over an SVG of
 * lines, both in percent of the band, so the words stay legible on a phone.
 */
export type { RouteVia } from "./kind-scenes";
export type KindChoice = "bookmark" | "sso" | "route";

const glide = { type: "spring", duration: 0.5, bounce: 0 } as const;
const draw = { duration: 0.4, ease: [0.22, 1, 0.36, 1], delay: 0.12 } as const;
const fadeOut = { duration: 0.14 } as const;
const instant = { duration: 0 } as const;

const icons: Record<SceneNode["icon"], LucideIcon> = {
  visitor: UserRound,
  site: SquareArrowOutUpRight,
  service: Server,
  account: KeyRound,
  gate: ShieldCheck,
  relay: RadioTower,
  machine: Laptop,
};

/** Dots run only while the stage is on screen and the tab is visible. */
function useLive(ref: RefObject<HTMLElement | null>) {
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

const pct = (value: number) => `${value}%`;

export function KindStage({
  kind,
  via,
  compact,
  toolbar,
  note,
}: {
  kind: KindChoice;
  via: RouteVia;
  /** Phones: the picture runs top to bottom. */
  compact: boolean;
  /** Above the picture (自架服務's 連線方式); its row keeps its height for every kind. */
  toolbar?: ReactNode;
  /** Under the picture: the scene's one line, with its ⓘ. */
  note: ReactNode;
}) {
  const reduced = Boolean(useReducedMotion());
  const scene = sceneOf(kind, via, compact);
  const box = useRef<HTMLDivElement>(null);
  const live = useLive(box);
  const at = (id: string) => scene.nodes.find((node) => node.id === id)!.at;
  const move = reduced ? instant : glide;

  return (
    <div ref={box} className="flex flex-col">
      <div className="flex min-h-11 items-center justify-end">{toolbar}</div>
      <div
        className={cn("relative", compact ? "h-[22rem]" : "h-56")}
        aria-hidden
        // The scene's id, for tests and for the tours waiting on a choice.
        data-scene={scene.id}
      >
        <AnimatePresence initial={false}>
          {scene.zone && <Zone key="zone" zone={scene.zone} reduced={reduced} />}
        </AnimatePresence>

        {/* Lines under the boxes, in a 100 × 100 box stretched to the band. */}
        <svg
          className="absolute inset-0 size-full overflow-visible"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <AnimatePresence initial={false}>
            {scene.edges.map((edge) => {
              const from = at(edge.from);
              const to = at(edge.to);
              return (
                <m.line
                  key={edge.id}
                  // A new line starts as a point at its source, then draws to its target.
                  initial={
                    reduced ? false : { x1: from.x, y1: from.y, x2: from.x, y2: from.y, opacity: 1 }
                  }
                  animate={{
                    x1: from.x,
                    y1: from.y,
                    x2: to.x,
                    y2: to.y,
                    opacity: 1,
                    transition: reduced ? instant : { default: move, x2: draw, y2: draw },
                  }}
                  exit={{ opacity: 0, transition: reduced ? instant : fadeOut }}
                  vectorEffect="non-scaling-stroke"
                  strokeWidth={1.5}
                  strokeLinecap="round"
                  strokeDasharray={edge.dashed ? "5 5" : undefined}
                  className="stroke-muted-foreground/50"
                />
              );
            })}
          </AnimatePresence>
        </svg>

        <AnimatePresence initial={false}>
          {scene.edges.map((edge) => {
            if (!edge.label && !edge.internet) return null;
            const from = at(edge.from);
            const to = at(edge.to);
            // Where the line crosses open space: between the boundary and the machine.
            const t = edge.internet ? (edge.markAt ?? 0.5) : 0.5;
            const spot = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t };
            return (
              <m.span
                key={`mark-${edge.id}`}
                initial={reduced ? false : { opacity: 0, left: pct(spot.x), top: pct(spot.y) }}
                animate={{
                  opacity: 1,
                  left: pct(spot.x),
                  top: pct(spot.y),
                  transition: reduced ? instant : { ...move, opacity: { ...draw, delay: 0.3 } },
                }}
                exit={{ opacity: 0, transition: reduced ? instant : fadeOut }}
                className="absolute z-[15] size-0"
              >
                {edge.internet ? (
                  <Internet compact={compact} />
                ) : (
                  <span
                    className={cn(
                      "absolute rounded-full bg-card px-1.5 text-[12px] whitespace-nowrap text-muted-foreground",
                      compact
                        ? "top-0 left-3 -translate-y-1/2"
                        : "bottom-1.5 left-0 -translate-x-1/2",
                    )}
                  >
                    {edge.label}
                  </span>
                )}
              </m.span>
            );
          })}
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {scene.nodes.map((node) => (
            <Box key={node.id} node={node} compact={compact} reduced={reduced} />
          ))}
        </AnimatePresence>

        {!reduced && live && (
          <Packet key={scene.id} points={scene.path.map(at)} pause={scene.pause} />
        )}
      </div>
      <div className="flex min-h-[2lh] items-start justify-center pt-3 text-center text-[13px] leading-snug text-muted-foreground sm:min-h-[1lh] sm:text-[14px]">
        <AnimatePresence initial={false} mode="wait">
          <m.div
            key={scene.id}
            initial={reduced ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={reduced ? instant : { duration: 0.16 }}
            aria-live="polite"
          >
            {note}
          </m.div>
        </AnimatePresence>
      </div>
      <p className="sr-only">{`${kindName[kind]}：${scene.label}`}</p>
    </div>
  );
}

/** 實驗室內網: a dashed area that grows or shrinks with the choice. */
function Zone({ zone, reduced }: { zone: NonNullable<Scene["zone"]>; reduced: boolean }) {
  const place = {
    left: pct(zone.left),
    top: pct(zone.top),
    width: pct(zone.right - zone.left),
    height: pct(zone.bottom - zone.top),
  };
  return (
    <m.div
      initial={reduced ? false : { ...place, opacity: 0 }}
      animate={{ ...place, opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={reduced ? instant : glide}
      className="absolute rounded-[18px] border-[1.5px] border-dashed border-muted-foreground/35 bg-foreground/[0.025]"
    >
      <span className="absolute top-2 left-3 text-[12px] leading-none font-medium text-muted-foreground">
        實驗室內網
      </span>
    </m.div>
  );
}

function Internet({ compact }: { compact: boolean }) {
  return (
    <>
      <span className="absolute grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-card text-muted-foreground ring-1 ring-muted-foreground/30">
        <Globe className="size-4" aria-hidden />
      </span>
      <span
        className={cn(
          "absolute text-[12px] whitespace-nowrap text-muted-foreground",
          compact ? "top-0 left-5 -translate-y-1/2" : "top-5 left-0 -translate-x-1/2",
        )}
      >
        網際網路
      </span>
    </>
  );
}

function Box({ node, compact, reduced }: { node: SceneNode; compact: boolean; reduced: boolean }) {
  const Icon = icons[node.icon];
  const place = { left: pct(node.at.x), top: pct(node.at.y) };
  return (
    <m.div
      // Enters where it stands; only its opacity and scale change.
      initial={reduced ? false : { ...place, opacity: 0, scale: 0.94 }}
      animate={{ ...place, opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96, transition: reduced ? instant : fadeOut }}
      transition={reduced ? instant : glide}
      style={{ width: compact ? node.width.compact : node.width.wide }}
      className={cn(
        "absolute z-10 flex -translate-x-1/2 -translate-y-1/2 items-center gap-2 rounded-[14px] px-2.5 py-2 text-left",
        node.tone === "gate"
          ? "bg-[color-mix(in_oklab,var(--color-primary)_11%,var(--color-card))] ring-1 ring-primary/45"
          : "bg-muted",
      )}
    >
      <Icon
        className={cn(
          "size-4 shrink-0",
          node.tone === "gate" ? "text-primary" : "text-muted-foreground",
        )}
        aria-hidden
      />
      {/* A box that becomes another thing (你的服務 → 你的機器) fades its words in. */}
      <m.span
        key={node.label}
        initial={reduced ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={reduced ? instant : { duration: 0.2, delay: 0.1 }}
        className="min-w-0"
      >
        <span className="block truncate text-[14px] leading-tight font-semibold">{node.label}</span>
        {node.sub && (
          <span className="block truncate text-[12px] leading-tight text-muted-foreground">
            {node.sub}
          </span>
        )}
      </m.span>
    </m.div>
  );
}

/**
 * The dot: visitor → … → service along the lines, under the boxes. At the 入口 (`pause`) it
 * waits a moment, then goes on; a rest before the next run. It starts once the scene settled.
 */
function Packet({ points, pause }: { points: Point[]; pause?: number }) {
  const frames: Point[] = [];
  points.forEach((point, index) => {
    if (index === pause && index > 0) {
      // Just short of the 入口, twice: the wait.
      const from = points[index - 1]!;
      const near = { x: from.x + (point.x - from.x) * 0.72, y: from.y + (point.y - from.y) * 0.72 };
      frames.push(near, near);
    }
    frames.push(point);
  });
  const legs = frames.length - 1;
  return (
    <m.span
      aria-hidden
      className="absolute z-[5] size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary shadow-[0_0_0_4px] shadow-primary/20"
      initial={{ left: pct(frames[0]!.x), top: pct(frames[0]!.y), opacity: 0 }}
      animate={{
        left: frames.map((point) => pct(point.x)),
        top: frames.map((point) => pct(point.y)),
        opacity: frames.map((_, index) => (index === 0 || index === legs ? 0 : 1)),
      }}
      transition={{
        duration: 0.9 + legs * 0.45,
        times: frames.map((_, index) => index / legs),
        ease: "easeInOut",
        repeat: Infinity,
        repeatDelay: 1,
        delay: 0.6,
      }}
    />
  );
}
