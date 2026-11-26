import type { Alignment, Side } from "driver.js";

/**
 * Tours as plain data: topics of steps, each step pointing at a `data-tour` anchor. This
 * module stays free of the DOM so the filtering and the step order can be tested.
 */
export type Viewport = "desktop" | "mobile";
export type Reveal = { click: string | readonly string[]; dismiss?: string };
const clickKey = (reveal: Reveal | undefined) => (reveal ? [reveal.click].flat().join(" ") : "");

export type TourStep<Need, Facts> = {
  /** `data-tour` names, first visible one wins; none shows a centered note. */
  anchor?: string | readonly string[];
  /** Page to open first (path and query, as in the address bar). */
  path?: string;
  /** Clicked in turn when the anchor is not on screen (a tab, a panel); `dismiss` undoes it. */
  reveal?: Reveal;
  /** Where to go when the tour ends on this step's page, e.g. away from an empty form. */
  exitTo?: string;
  only?: Viewport;
  needs?: Need;
  title: string;
  /** Short paragraphs separated by a blank line; plain text, escaped when built. */
  body: string | ((facts: Facts) => string);
  side?: Side;
  align?: Alignment;
};

export type TourTopic<Id extends string, Need, Facts> = {
  id: Id;
  label: string;
  summary: string;
  needs?: Need;
  steps: TourStep<Need, Facts>[];
};

export type PlannedStep = {
  topic: string;
  topicLabel: string;
  /** 1-based place within its topic, and the topic's length. */
  position: number;
  count: number;
  anchors: string[];
  path?: string;
  reveal?: Reveal;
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
 * The steps to show for the chosen topics: topics and steps this person may not use are left
 * out, and so are steps meant for the other screen size. Topics left empty are dropped.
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
    const steps = topic.steps.filter(
      (step) =>
        (step.only === undefined || step.only === options.viewport) &&
        (step.needs === undefined || options.allows(step.needs)),
    );
    steps.forEach((step, index) => {
      const body = typeof step.body === "function" ? step.body(options.facts) : step.body;
      plan.push({
        topic: topic.id,
        topicLabel: topic.label,
        position: index + 1,
        count: steps.length,
        anchors: step.anchor === undefined ? [] : [step.anchor].flat(),
        path: step.path,
        reveal: step.reveal,
        exitTo: step.exitTo,
        title: escapeHtml(step.title),
        html: paragraphs(body),
        side: step.side,
        align: step.align,
      });
    });
  }
  return plan;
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
