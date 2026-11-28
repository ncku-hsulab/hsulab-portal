import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/app/components/brand-mark";
import { cn } from "@/lib/utils";

export type TerminalLine =
  | { kind: "command"; text: string }
  | { kind: "output"; text: string; tone?: "done" | "muted" };

type Frame = { lines: number; typed: number };

const TYPE_MS = 28;
const AFTER_COMMAND_MS = 420;
const OUTPUT_MS = 260;

/** Total characters typed so far for each step, as one frame per tick. */
function nextFrame(script: TerminalLine[], frame: Frame): { frame: Frame; delay: number } | null {
  const current = script[frame.lines];
  if (!current) return null;
  if (current.kind === "command" && frame.typed < current.text.length) {
    return { frame: { ...frame, typed: frame.typed + 1 }, delay: TYPE_MS + Math.random() * 22 };
  }
  const next = script[frame.lines + 1];
  const pause = current.kind === "command" ? AFTER_COMMAND_MS : OUTPUT_MS;
  return { frame: { lines: frame.lines + 1, typed: 0 }, delay: next ? pause : 0 };
}

/**
 * A scripted terminal session that plays once when it scrolls into view: commands type out,
 * their output follows. Decoration only; the real commands are the steps below it.
 */
export function LaunchTerminal({ script, summary }: { script: TerminalLine[]; summary: string }) {
  const reduced = useReducedMotion();
  const root = useRef<HTMLDivElement>(null);
  const finished: Frame = { lines: script.length, typed: 0 };
  const [frame, setFrame] = useState<Frame>({ lines: 0, typed: 0 });
  const [playing, setPlaying] = useState(false);
  const [run, setRun] = useState(0);

  // Start the first time the window is on screen.
  useEffect(() => {
    if (reduced) return;
    const node = root.current;
    if (!node) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setPlaying(true);
          observer.disconnect();
        }
      },
      { threshold: 0.4 },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [reduced]);

  useEffect(() => {
    if (!playing || reduced) return;
    let current: Frame = { lines: 0, typed: 0 };
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const step = nextFrame(script, current);
      if (!step) {
        setPlaying(false);
        return;
      }
      current = step.frame;
      setFrame(current);
      timer = setTimeout(tick, step.delay);
    };
    setFrame(current);
    timer = setTimeout(tick, 500);
    return () => clearTimeout(timer);
  }, [playing, reduced, run, script]);

  const shown = reduced ? finished : frame;
  const done = shown.lines >= script.length;

  return (
    <div ref={root} className="relative">
      <p className="sr-only">{summary}</p>
      <div
        aria-hidden
        className="overflow-hidden rounded-[22px] bg-[#16201a] text-[#e8ebe3] shadow-[var(--shadow-float)] max-sm:-mx-4 max-sm:rounded-none"
      >
        <div className="flex h-11 items-center gap-2 px-4 text-[12px] text-[#8f9a8c]">
          <BrandMark tone="dark" className="size-4" />
          <span className="font-mono tracking-wide">hsulab</span>
          {done && !reduced && (
            <button
              type="button"
              tabIndex={-1}
              onClick={() => {
                setFrame({ lines: 0, typed: 0 });
                setRun((value) => value + 1);
                setPlaying(true);
              }}
              className="ml-auto rounded-full px-2 py-1 text-[12px] text-[#8f9a8c] transition-colors hover:text-[#e8ebe3]"
            >
              重播
            </button>
          )}
        </div>
        <div className="min-h-[15.5rem] px-5 pt-1 pb-6 font-mono text-[13px] leading-[1.9] sm:px-6 sm:text-[14px]">
          {script.map((line, index) => {
            if (index > shown.lines) return null;
            const typing = index === shown.lines;
            if (line.kind === "output") {
              if (typing) return null;
              return (
                <p
                  key={index}
                  className={cn(
                    "pl-4 break-all whitespace-pre-wrap",
                    line.tone === "done" && "text-[var(--marker)]",
                    line.tone === "muted" && "text-[#8f9a8c]",
                  )}
                >
                  {line.text}
                </p>
              );
            }
            return (
              <p key={index} className="break-all whitespace-pre-wrap">
                <span className="mr-2 text-[#8f9a8c] select-none">$</span>
                {typing ? line.text.slice(0, shown.typed) : line.text}
                {typing && <Cursor />}
              </p>
            );
          })}
          {done && (
            <p>
              <span className="mr-2 text-[#8f9a8c] select-none">$</span>
              {!reduced && <Cursor />}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

function Cursor() {
  return (
    <span className="ml-px inline-block h-[1.1em] w-[0.55em] translate-y-[0.2em] bg-[#e8ebe3] motion-safe:animate-[cli-blink_1.1s_steps(1)_infinite]" />
  );
}
