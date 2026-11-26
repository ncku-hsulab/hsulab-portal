import type { Alignment, Side } from "driver.js";

/**
 * Tours as plain data: topics with one path of steps for wide screens and one for phones,
 * each step pointing at a `data-tour` anchor. This module stays free of the DOM so step
 * building, skipping and resuming can be tested.
 */
export type Viewport = "desktop" | "mobile";
export type Reveal = { click: string | readonly string[]; dismiss?: string };
const clickKey = (reveal: Reveal | undefined) => (reveal ? [reveal.click].flat().join(" ") : "");

export type TourStep<Need, Facts> = {
  /** `data-tour` names, first visible one wins; none shows a centered note. */
  anchor?: string | readonly string[];
  /**
   * A container to light up instead, e.g. the sheet holding the anchor: the sheet stays
   * readable, the anchor gets a ring and the note goes beside the whole sheet.
   */
  frame?: string;
  /** Page to open first (path and query, as in the address bar). */
  path?: string;
  /** Clicked in turn when the anchor is not on screen (a tab, a panel); `dismiss` undoes it. */
  reveal?: Reveal;
  /**
   * The highlighted control is the way on, as on a phone's tab bar: "下一步" taps it, and
   * tapping it yourself moves the tour along too.
   */
  tap?: boolean;
  /** Where to go when the tour ends on this step's page, e.g. away from an empty form. */
  exitTo?: string;
  needs?: Need;
  title: string;
  /** What it is for: short paragraphs separated by a blank line; plain text, escaped. */
  body: string | ((facts: Facts) => string);
  /** What to do here, set apart below the explanation, e.g. "點「應用目錄」進去。" */
  action?: string | ((facts: Facts) => string);
  side?: Side;
  align?: Alignment;
};

export type TourTopic<Id extends string, Need, Facts> = {
  id: Id;
  label: string;
  summary: string;
  needs?: Need;
  /** Sidebar and toolbars. */
  desktop: TourStep<Need, Facts>[];
  /** Tab bar, its sheet and floating buttons: the way a phone really gets there. */
  mobile: TourStep<Need, Facts>[];
};

export type PlannedStep = {
  topic: string;
  topicLabel: string;
  /** 1-based place within its topic, and the topic's length. */
  position: number;
  count: number;
  anchors: string[];
  frame?: string;
  path?: string;
  reveal?: Reveal;
  tap: boolean;
  exitTo?: string;
  title: string;
  /** Escaped HTML for the popover. */
  html: string;
  side?: Side;
  align?: Alignment;
};

const entities: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
export const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (char) => entities[char]!);

/** Paragraphs from plain text: escaped, so server facts in the copy cannot add markup. */
export const paragraphs = (text: string) =>
  text
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `<p>${escapeHtml(part)}</p>`)
    .join("");

/** The topics this person may use, in their defined order. */
export function availableTopics<T extends { needs?: Need }, Need>(
  topics: readonly T[],
  allows: (need: Need) => boolean,
): T[] {
  return topics.filter((topic) => topic.needs === undefined || allows(topic.needs));
}

/**
 * The steps to show for the chosen topics on this screen size: the topic's own path for it,
 * without topics and steps this person may not use. Topics left empty are dropped.
 */
export function buildPlan<Id extends string, Need, Facts>(
  topics: readonly TourTopic<Id, Need, Facts>[],
  options: {
    allows: (need: Need) => boolean;
    viewport: Viewport;
    facts: Facts;
    /** Topic ids to include; all available ones when omitted. */
    only?: readonly Id[];
  },
): PlannedStep[] {
  const plan: PlannedStep[] = [];
  for (const topic of availableTopics(topics, options.allows)) {
    if (options.only && !options.only.includes(topic.id)) continue;
    const steps = topic[options.viewport].filter(
      (step) => step.needs === undefined || options.allows(step.needs),
    );
    const text = (value: string | ((facts: Facts) => string)) =>
      typeof value === "function" ? value(options.facts) : value;
    steps.forEach((step, index) => {
      const action = step.action === undefined ? "" : text(step.action);
      plan.push({
        topic: topic.id,
        topicLabel: topic.label,
        position: index + 1,
        count: steps.length,
        anchors: step.anchor === undefined ? [] : [step.anchor].flat(),
        frame: step.frame,
        path: step.path,
        reveal: step.reveal,
        tap: step.tap ?? false,
        exitTo: step.exitTo,
        title: escapeHtml(step.title),
        html:
          paragraphs(text(step.body)) +
          (action ? `<p class="tour-action">${escapeHtml(action)}</p>` : ""),
        side: step.side,
        align: step.align,
      });
    });
  }
  return plan;
}

/** The forward button's words: the end of a topic says a new one follows. */
export function nextLabel(plan: readonly PlannedStep[], index: number): string {
  const step = plan[index];
  const next = plan[index + 1];
  if (!step || !next) return "完成";
  return next.topic !== step.topic ? "下一單元" : "下一步";
}

/**
 * From `start`, the first step `probe` can show, moving in `direction`; null when none is
 * left. Steps whose anchor never appears are skipped instead of stopping the tour.
 */
export async function seek(
  start: number,
  direction: 1 | -1,
  length: number,
  probe: (index: number) => Promise<boolean>,
): Promise<number | null> {
  for (let index = start; index >= 0 && index < length; index += direction)
    if (await probe(index)) return index;
  return null;
}

/** The control to click when moving between two steps: what the first one revealed. */
export function dismissBetween(
  from: PlannedStep | undefined,
  to: PlannedStep | undefined,
): string | null {
  const dismiss = from?.reveal?.dismiss;
  if (!dismiss) return null;
  return clickKey(to?.reveal) === clickKey(from?.reveal) ? null : dismiss;
}

/** Whether the address bar already shows `target` (path, plus its query when it has one). */
export function atPath(target: string, location: { pathname: string; search: string }) {
  const [path, query] = target.split("?");
  if (location.pathname.replace(/\/$/, "") !== (path ?? "").replace(/\/$/, "")) return false;
  if (!query) return true;
  const want = new URLSearchParams(query);
  const have = new URLSearchParams(location.search);
  return [...want].every(([key, value]) => have.get(key) === value);
}

/** Where a full tour stopped, kept on this device so it can carry on later. */
export type TourResume = { topic: string; position: number };

/** Topics passed so far: every topic whose last step lies before `reached` (or all, when done). */
export function passedTopics(
  plan: readonly PlannedStep[],
  reached: number,
  completed: boolean,
): string[] {
  const passed = new Set<string>();
  plan.forEach((step, index) => {
    if (step.position === step.count && (completed || index < reached)) passed.add(step.topic);
  });
  return [...passed];
}

/**
 * Where to carry on: the very step when this screen size still has it, else the start of its
 * topic, else the beginning. The phone and desktop paths differ, so positions may not match.
 */
export function resumeIndex(plan: readonly PlannedStep[], resume: TourResume | null): number {
  if (!resume) return 0;
  const exact = plan.findIndex(
    (step) => step.topic === resume.topic && step.position === resume.position,
  );
  if (exact >= 0) return exact;
  const topic = plan.findIndex((step) => step.topic === resume.topic);
  return topic >= 0 ? topic : 0;
}

/**
 * What this device remembers between visits: the topics already seen and where a full tour
 * stopped. Whether the tour is due at all stays on the server.
 */
export type TourMemory = { version: number; seen: string[]; resume: TourResume | null };

export const emptyMemory = (version: number): TourMemory => ({ version, seen: [], resume: null });

/** Stored data from an unknown source: anything malformed or from an older tour starts over. */
export function parseMemory(raw: unknown, version: number): TourMemory {
  if (typeof raw !== "object" || raw === null) return emptyMemory(version);
  const value = raw as Record<string, unknown>;
  if (value.version !== version) return emptyMemory(version);
  const seen = Array.isArray(value.seen)
    ? value.seen.filter((item): item is string => typeof item === "string").slice(0, 32)
    : [];
  const resume = value.resume as Record<string, unknown> | null | undefined;
  const valid =
    typeof resume === "object" &&
    resume !== null &&
    typeof resume.topic === "string" &&
    Number.isInteger(resume.position) &&
    (resume.position as number) > 0;
  return {
    version,
    seen: [...new Set(seen)],
    resume: valid ? { topic: resume.topic as string, position: resume.position as number } : null,
  };
}

/**
 * After a run: add what was seen; a full tour left midway remembers its step, a finished one
 * (or a single topic) leaves nothing to carry on.
 */
export function afterRun(
  memory: TourMemory,
  run: {
    plan: readonly PlannedStep[];
    reached: number;
    completed: boolean;
    whole: boolean;
  },
): TourMemory {
  const seen = [
    ...new Set([...memory.seen, ...passedTopics(run.plan, run.reached, run.completed)]),
  ];
  const step = run.plan[run.reached];
  const resume =
    run.whole && !run.completed && step && run.reached > 0
      ? { topic: step.topic, position: step.position }
      : run.whole
        ? null
        : memory.resume;
  return { version: memory.version, seen, resume };
}
