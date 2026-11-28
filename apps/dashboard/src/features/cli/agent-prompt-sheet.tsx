import { motion, useReducedMotion } from "motion/react";
import { AGENT_PROMPT } from "./agent-prompt";

/** The prompt without its trailing "My task:" line, which is shown with a placeholder. */
const promptBody = AGENT_PROMPT.replace(/\n?My task:\s*$/, "").trimEnd();

/** The sheets behind the prompt, fanned out once the stack scrolls into view. */
const sheets = [
  { rotate: -3.2, x: -14, y: 14 },
  { rotate: 2.2, x: 12, y: 8 },
] as const;

/**
 * The agent prompt as a paper document on a small stack, with a placeholder after
 * 「My task:」 that shows where the member writes; the placeholder is not copied.
 */
export function AgentPromptSheet() {
  const reduced = useReducedMotion();
  return (
    <div className="relative isolate">
      {sheets.map((sheet, index) => (
        <motion.div
          key={index}
          aria-hidden
          className="absolute inset-0 -z-10 rounded-[18px] bg-card shadow-soft max-sm:hidden"
          style={{ opacity: index === 0 ? 0.7 : 0.9 }}
          initial={reduced ? sheet : { rotate: 0, x: 0, y: 0 }}
          whileInView={sheet}
          viewport={{ once: true, amount: 0.4 }}
          transition={
            reduced
              ? { duration: 0 }
              : { type: "spring", stiffness: 120, damping: 18, delay: 0.1 + index * 0.08 }
          }
        />
      ))}
      <div className="rounded-[18px] bg-card px-4 pt-5 pb-7 shadow-[0_24px_60px_-32px_rgb(25_28_24/0.45),0_2px_6px_rgb(25_28_24/0.05)] max-sm:-mx-4 max-sm:rounded-none sm:px-8 sm:pt-6 sm:pb-8">
        <p className="mb-4 font-mono text-[12px] text-muted-foreground">提示詞 · English</p>
        <pre className="m-0 font-mono text-[12.5px] leading-[1.8] break-words whitespace-pre-wrap text-foreground/85 sm:text-[13px]">
          {promptBody}
          {"\n\nMy task: "}
          <span className="rounded bg-marker/70 px-1.5 py-0.5 font-sans text-foreground select-none">
            在這裡寫下你的任務
          </span>
        </pre>
      </div>
    </div>
  );
}
