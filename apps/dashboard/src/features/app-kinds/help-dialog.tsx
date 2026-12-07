import { ChevronLeft, ChevronRight, CircleHelp } from "lucide-react";
import {
  animate,
  m,
  useDragControls,
  useMotionValue,
  useReducedMotion,
  type AnimationPlaybackControls,
  type PanInfo,
} from "motion/react";
import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@ncku-hsulab/ui/dialog";
import { Footnote } from "@ncku-hsulab/ui/list";
import { DocLink } from "@/features/docs/doc-link";
import { help, type HelpSection } from "./copy";
import { HelpDiagram } from "./diagrams";

/** The pages' spring: quick, no bounce, carrying the finger's speed (as swipe-row's). */
const SPRING = { type: "spring", stiffness: 420, damping: 44, mass: 0.9 } as const;
/** A flick this fast (px/s) turns the page whatever the distance. */
const FLICK = 450;
/** Trackpad swipes: the gesture ends this long after its last wheel event. */
const WHEEL_IDLE_MS = 140;

/** iOS's rubber band: the farther past the end, the less it follows. */
function rubber(overshoot: number, size: number) {
  const c = 0.55;
  return (overshoot * size * c) / (size + c * Math.abs(overshoot));
}

/**
 * 說明: only what 新增應用 itself leaves open (copy.ts `help`), a page each. The pages sit side
 * by side and move as one: a finger drags them (the axis locks on the first move, so the sheet
 * still scrolls vertically), a flick or a drag past a third turns the page, and the ends stretch.
 * A trackpad's sideways swipe does the same; the arrows, the dots and ← → turn pages too.
 *
 * Every page is always rendered, so a fast or interrupted swipe never shows a blank one; a page's
 * diagram waits on its first frame and starts only once that page has settled. Under reduced
 * motion the pages change at once (a drag still follows the finger: it is the person moving it).
 */
export function AppKindsHelp({
  open,
  onOpenChange,
  only,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Just these sections (e.g. the 連線 step's), in their usual order. */
  only?: HelpSection["id"][];
}) {
  const sections = only ? help.filter((section) => only.includes(section.id)) : help;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent surface="adaptive" style={{ maxWidth: "34rem" }} className="gap-0 p-0">
        {/* Remounted on every opening: it starts from the first page. */}
        <Pages sections={sections} />
      </DialogContent>
    </Dialog>
  );
}

function Pages({ sections }: { sections: HelpSection[] }) {
  const reduced = Boolean(useReducedMotion());
  const last = sections.length - 1;
  const many = last > 0;
  const viewport = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const x = useMotionValue(0);
  const drag = useDragControls();
  /** The page being shown or moved to. */
  const [index, setIndex] = useState(0);
  const at = useRef(0);
  /** The page that has come to rest: its diagram plays. */
  const [settled, setSettled] = useState(0);
  const settling = useRef<AnimationPlaybackControls | null>(null);
  /** A drag just ended: the click that follows it is not a tap. */
  const dragged = useRef(false);

  // The page width; a resize keeps the current page in place.
  useLayoutEffect(() => {
    const node = viewport.current;
    if (!node) return;
    let known = -1;
    const measure = () => {
      const next = node.clientWidth;
      if (next === known) return;
      known = next;
      setWidth(next);
      settling.current?.stop();
      x.set(-at.current * next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [x]);

  function go(target: number, velocity = 0) {
    const next = Math.max(0, Math.min(last, target));
    at.current = next;
    setIndex(next);
    settling.current?.stop();
    if (reduced || !width) {
      x.set(-next * width);
      setSettled(next);
      return;
    }
    settling.current = animate(x, -next * width, {
      ...SPRING,
      velocity,
      onComplete: () => setSettled(next),
    });
  }

  function onDragEnd(_: unknown, info: PanInfo) {
    dragged.current = true;
    window.setTimeout(() => (dragged.current = false), 0);
    const from = at.current;
    const moved = -x.get() / width - from;
    const step =
      Math.abs(info.velocity.x) > FLICK
        ? -Math.sign(info.velocity.x)
        : Math.abs(moved) > 1 / 3
          ? Math.sign(moved)
          : 0;
    go(from + step, info.velocity.x);
  }

  // A trackpad's sideways swipe: the pages follow it, then settle as a drag does. Not passive,
  // so the browser does not also take it as 上一頁.
  const wheel = useRef<{ offset: number; timer: number } | null>(null);
  const onWheel = useEffectEvent((event: WheelEvent) => {
    if (!many || !width || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return;
    event.preventDefault();
    settling.current?.stop();
    const gesture = (wheel.current ??= { offset: 0, timer: 0 });
    gesture.offset = Math.max(-width, Math.min(width, gesture.offset - event.deltaX));
    const position = -at.current * width + gesture.offset;
    const min = -last * width;
    x.set(
      position > 0
        ? rubber(position, width)
        : position < min
          ? min + rubber(position - min, width)
          : position,
    );
    window.clearTimeout(gesture.timer);
    gesture.timer = window.setTimeout(() => {
      wheel.current = null;
      const moved = -gesture.offset / width;
      go(at.current + (Math.abs(moved) > 0.15 ? Math.sign(moved) : 0));
    }, WHEEL_IDLE_MS);
  });
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    const listener = (event: WheelEvent) => onWheel(event);
    node.addEventListener("wheel", listener, { passive: false });
    return () => {
      node.removeEventListener("wheel", listener);
      if (wheel.current) window.clearTimeout(wheel.current.timer);
    };
  }, []);

  // ← → (and Home, End) turn pages wherever the focus is in this modal dialog, its close
  // button included; a field or an open menu keeps its own keys.
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (!many || event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return;
    if ((event.target as Element | null)?.closest?.("input, textarea, [role=menu], [role=listbox]"))
      return;
    const target =
      event.key === "ArrowRight"
        ? at.current + 1
        : event.key === "ArrowLeft"
          ? at.current - 1
          : event.key === "Home"
            ? 0
            : event.key === "End"
              ? last
              : null;
    if (target === null) return;
    event.preventDefault();
    go(target);
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, []);

  const section = sections[index]!;
  return (
    <div>
      <div className="px-5 pt-5 pb-1">
        {/* The grab handle on phones, where this is a bottom sheet. */}
        <span
          aria-hidden
          className="mx-auto -mt-2 mb-2 block h-1 w-10 rounded-full bg-muted sm:hidden"
        />
        <DialogTitle className="pr-8 text-[19px] font-semibold">說明</DialogTitle>
        <DialogDescription className="sr-only">
          {sections.map((item) => item.title).join("、")}
          {many && "：左右滑動或用方向鍵切換。"}
        </DialogDescription>
      </div>

      <div
        ref={viewport}
        // Clip, not hidden: a focused ⓘ or link must not scroll the pages sideways.
        className="overflow-x-clip"
        role={many ? "region" : undefined}
        aria-roledescription={many ? "輪播" : undefined}
        aria-label={many ? "說明的內容" : undefined}
      >
        <m.div
          className={cn("flex items-start", many && "touch-pan-y")}
          style={{ x }}
          drag={many && width > 0 ? "x" : false}
          dragControls={drag}
          dragListener={false}
          dragDirectionLock
          dragMomentum={false}
          dragConstraints={{ left: -last * width, right: 0 }}
          dragElastic={0.18}
          onDragEnd={onDragEnd}
          // Fingers and pens drag; a mouse selects text (it has the arrows and the dots).
          onPointerDown={(event) => {
            if (many && event.pointerType !== "mouse") drag.start(event);
          }}
          onClickCapture={(event) => {
            if (!dragged.current) return;
            event.preventDefault();
            event.stopPropagation();
          }}
        >
          {sections.map((item, position) => (
            <Page
              key={item.id}
              section={item}
              current={position === index}
              playing={position === settled}
              label={many ? `第 ${position + 1} 頁，共 ${last + 1} 頁` : undefined}
            />
          ))}
        </m.div>
      </div>

      {many ? (
        <div className="flex items-center justify-between gap-3 px-3 pt-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => go(index - 1)}
            disabled={index === 0}
            aria-label="上一頁"
            className="grid size-11 place-items-center rounded-full text-primary hover:bg-muted focus-inset disabled:opacity-30"
          >
            <ChevronLeft className="size-5" aria-hidden />
          </button>
          <div className="flex" role="group" aria-label="頁面">
            {sections.map((item, position) => (
              <button
                key={item.id}
                type="button"
                aria-label={item.title}
                aria-current={position === index ? "true" : undefined}
                onClick={() => go(position)}
                className="grid h-11 w-8 place-items-center rounded-full focus-inset"
              >
                <span
                  className={cn(
                    "block h-1.5 rounded-full transition-[width,background-color] duration-200 motion-reduce:transition-none",
                    position === index ? "w-4 bg-primary" : "w-1.5 bg-muted-foreground/40",
                  )}
                />
              </button>
            ))}
          </div>
          <button
            type="button"
            onClick={() => go(index + 1)}
            disabled={index === last}
            aria-label="下一頁"
            className="grid size-11 place-items-center rounded-full text-primary hover:bg-muted focus-inset disabled:opacity-30"
          >
            <ChevronRight className="size-5" aria-hidden />
          </button>
        </div>
      ) : (
        <div className="pb-[calc(1.25rem+env(safe-area-inset-bottom))]" />
      )}
      {many && (
        <p className="sr-only" aria-live="polite">
          {section.title}
        </p>
      )}
    </div>
  );
}

/** One page: its title, its picture, one line with the reasoning behind ⓘ, and the docs. */
function Page({
  section,
  current,
  playing,
  label,
}: {
  section: HelpSection;
  /** Shown or being moved to; the others are out of reach of focus and screen readers. */
  current: boolean;
  /** Settled here: the picture runs. */
  playing: boolean;
  label?: string;
}) {
  return (
    <section
      aria-label={label ? `${section.title}，${label}` : section.title}
      aria-roledescription={label ? "頁" : undefined}
      aria-hidden={current ? undefined : true}
      inert={!current}
      className="w-full shrink-0 px-5"
    >
      <h3 className="text-[15px] font-semibold">{section.title}</h3>
      {/* Re-keyed when it starts or stops, so it always starts from its first phase. */}
      <HelpDiagram
        key={playing ? "playing" : "still"}
        id={section.id}
        bare
        active={playing}
        className="mx-auto my-3"
      />
      <Footnote
        className="mt-0 px-0 text-[15px] leading-relaxed text-foreground"
        infoLabel={section.title}
        info={section.info}
      >
        {section.line}
      </Footnote>
      <p className="mt-1.5 text-[15px]">
        <DocLink topic={section.doc.topic} section={section.doc.section} />
      </p>
    </section>
  );
}

/** The 說明 button and its dialog, for a header's actions or a step. */
export function AppKindsHelpButton({
  only,
  label = "說明",
  compact = false,
}: {
  only?: HelpSection["id"][];
  label?: string;
  /** A header action: the icon alone below 1024 px (the phone bar), with its label above. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={label}
        className={cn(
          "inline-flex h-10 items-center gap-1.5 rounded-full text-[15px] text-primary hover:bg-muted focus-inset",
          // In a phone's top bar it is the icon alone, so the title keeps its room.
          compact ? "w-10 justify-center lg:w-auto lg:px-3" : "px-3",
        )}
      >
        <CircleHelp className="size-[18px] shrink-0" aria-hidden />
        <span className={compact ? "max-lg:sr-only" : undefined}>{label}</span>
      </button>
      <AppKindsHelp open={open} onOpenChange={setOpen} only={only} />
    </>
  );
}
