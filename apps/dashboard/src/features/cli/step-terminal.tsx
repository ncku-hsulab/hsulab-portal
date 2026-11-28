import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { BrandMark } from "@/app/components/brand-mark";
import { CopyButton } from "@/features/nas/copy-button";
import { cn } from "@/lib/utils";
import type { TerminalLine } from "./session";

/** How far the active step has played: whole lines shown, characters of the one typing. */
type Frame = { step: number; lines: number; chars: number };

const charDelay = (text: string) => (text.length > 60 ? 25 : 32) + Math.random() * 6 - 3;

const muted = "text-[#f6f5f0]/65";

function Cursor() {
  return (
    <span className="ml-px inline-block h-[1.15em] w-[0.6em] translate-y-[0.2em] bg-current motion-safe:animate-[cli-blink_1.05s_steps(1)_infinite]" />
  );
}

function LineView({ line, chars }: { line: TerminalLine; chars?: number }) {
  const text = chars === undefined ? line.text : line.text.slice(0, chars);
  if (line.kind === "command")
    return (
      <p className="break-all whitespace-pre-wrap">
        <span className={cn("mr-[1ch] select-none", muted)}>$</span>
        {text}
        {chars !== undefined && <Cursor />}
      </p>
    );
  if (line.kind === "comment")
    return <p className={cn("break-all whitespace-pre-wrap", muted)}>{text}</p>;
  return (
    <p className={cn("break-all whitespace-pre-wrap pl-[2ch]", line.tone === "muted" && muted)}>
      <span className={line.tone === "ok" ? "text-marker" : undefined}>
        {line.tone === "ok" ? "✓" : "→"}
      </span>{" "}
      {text}
    </p>
  );
}

type Tab = { value: string; label: string };

function TitleBar({
  label,
  copy,
  tabs,
  tab,
  onTab,
}: {
  label?: string;
  copy?: string;
  tabs?: Tab[];
  tab?: string;
  onTab?: (value: string) => void;
}) {
  return (
    <div className={cn("flex h-11 shrink-0 items-center gap-2 px-4 sm:px-5", muted)}>
      <BrandMark tone="dark" className="size-4" />
      {tabs ? (
        <div role="tablist" aria-label="作業系統" className="flex items-center gap-1">
          {tabs.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={item.value === tab}
              onClick={() => onTab?.(item.value)}
              className="rounded-full px-2.5 py-1 font-mono text-[12px] transition-colors hover:text-[#f6f5f0] aria-selected:bg-white/10 aria-selected:text-[#f6f5f0] focus-visible:ring-2 focus-visible:ring-white/40 focus-visible:outline-none"
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : (
        <span aria-hidden className="font-mono text-[12.5px]">
          hsulab
        </span>
      )}
      {copy && (
        <CopyButton
          value={copy}
          label="指令"
          className="-mr-2 ml-auto text-[#a4ab9f] hover:bg-white/10 hover:text-[#f6f5f0]"
        />
      )}
      {label && <span className="ml-auto font-mono text-[12px] tabular-nums">{label}</span>}
    </div>
  );
}

const surface = "overflow-hidden rounded-[20px] bg-[#1f231e] font-mono text-[#f6f5f0]";

/**
 * The sticky terminal of the steps: its session grows with the active step. A step plays
 * (commands typed, outputs line by line) the first time it becomes active; steps before it
 * show whole, steps after it are not shown yet. Reduced motion shows each state at once.
 * Decorative: `summary` is what screen readers get.
 */
export function StepTerminal({
  steps,
  active,
  labels,
  summary,
}: {
  /** One group of lines per step; keep the array stable between renders. */
  steps: TerminalLine[][];
  active: number;
  labels: string[];
  summary: string;
}) {
  const reduced = useReducedMotion();
  const body = useRef<HTMLDivElement>(null);
  const [played, setPlayed] = useState(-1);
  const [frame, setFrame] = useState<Frame>({ step: -1, lines: 0, chars: 0 });

  useEffect(() => {
    const lines = steps[active];
    if (!lines || reduced || active <= played) return;
    let lineIndex = 0;
    let chars = 0;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const line = lines[lineIndex];
      if (!line) {
        setPlayed((value) => Math.max(value, active));
        return;
      }
      if (line.kind === "command" && chars < line.text.length) {
        chars++;
        setFrame({ step: active, lines: lineIndex, chars });
        timer = setTimeout(tick, charDelay(line.text));
        return;
      }
      lineIndex++;
      chars = 0;
      setFrame({ step: active, lines: lineIndex, chars: 0 });
      const next = lines[lineIndex];
      timer = setTimeout(tick, !next ? 0 : line.kind === "command" ? 380 : 240);
    };
    timer = setTimeout(tick, 280);
    return () => {
      clearTimeout(timer);
      // A step left mid-way starts over when it is active again.
      setFrame({ step: -1, lines: 0, chars: 0 });
    };
  }, [active, played, reduced, steps]);

  // Whole for steps already played (or with reduced motion); otherwise the typing frame.
  const whole = reduced || active <= played;
  const current =
    active < 0
      ? undefined
      : whole
        ? { lines: steps[active]!.length, chars: 0 }
        : frame.step === active
          ? frame
          : { lines: 0, chars: 0 };

  // Keep the newest line in view, like a real terminal once it fills.
  useEffect(() => {
    const node = body.current;
    if (node) node.scrollTop = node.scrollHeight;
  });

  const activeLines = active >= 0 ? steps[active]! : [];
  const typing = current ? activeLines[current.lines] : undefined;
  const finished = active < 0 || (current && current.lines >= activeLines.length);

  return (
    <figure className="m-0">
      <figcaption className="sr-only">{summary}</figcaption>
      <div
        aria-hidden
        className={cn(
          surface,
          "flex h-[29rem] flex-col shadow-[0_30px_70px_-36px_rgb(25_28_24/0.6)]",
        )}
      >
        <TitleBar label={active >= 0 ? labels[active] : undefined} />
        <div
          ref={body}
          className="grid min-h-0 flex-1 content-start gap-1 overflow-hidden px-6 pt-2 pb-6 text-[13.5px] leading-6"
        >
          {steps
            .slice(0, Math.max(active, 0))
            .flatMap((lines, step) =>
              lines.map((line, index) => <LineView key={`${step}-${index}`} line={line} />),
            )}
          {current &&
            activeLines
              .slice(0, current.lines)
              .map((line, index) => <LineView key={`${active}-${index}`} line={line} />)}
          {typing?.kind === "command" && current && current.chars > 0 && (
            <LineView line={typing} chars={current.chars} />
          )}
          {(finished || (typing?.kind === "command" && current?.chars === 0)) && (
            <p>
              <span className={cn("mr-[1ch]", muted)}>$</span>
              <Cursor />
            </p>
          )}
        </div>
      </div>
    </figure>
  );
}

/** A step's lines as a small static terminal, for screens without the sticky one. */
export function TerminalSnippet({
  lines,
  copy,
  tabs,
  tab,
  onTab,
}: {
  lines: TerminalLine[];
  copy?: string;
  tabs?: Tab[];
  tab?: string;
  onTab?: (value: string) => void;
}) {
  return (
    <div className={cn(surface, "max-sm:-mx-4 max-sm:rounded-none")}>
      <TitleBar copy={copy} tabs={tabs} tab={tab} onTab={onTab} />
      <div aria-hidden className="grid gap-1 px-4 pb-5 text-[12.5px] leading-6 sm:px-5">
        {lines.map((line, index) => (
          <LineView key={index} line={line} />
        ))}
      </div>
    </div>
  );
}
