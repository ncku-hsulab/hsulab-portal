import { motion, useReducedMotion } from "motion/react";
import type { ElementType } from "react";
import { cn } from "@/lib/utils";

const snap = [0.16, 1, 0.3, 1] as const;

/**
 * A short heading whose characters rise out of a slight blur in quick succession.
 * The element keeps the plain text as its accessible name; the animated pieces are hidden.
 */
export function RevealText({
  text,
  as: Tag = "span",
  delay = 0,
  className,
}: {
  text: string;
  as?: ElementType;
  delay?: number;
  className?: string;
}) {
  const reduced = useReducedMotion();
  if (reduced) return <Tag className={className}>{text}</Tag>;
  return (
    <Tag aria-label={text} className={cn("whitespace-pre-wrap", className)}>
      {Array.from(text).map((char, index) => (
        <motion.span
          key={`${index}-${char}`}
          aria-hidden
          className="inline-block"
          initial={{ opacity: 0, y: "0.45em", filter: "blur(6px)" }}
          animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
          transition={{ duration: 0.42, delay: delay + index * 0.028, ease: snap }}
        >
          {char === " " ? " " : char}
        </motion.span>
      ))}
    </Tag>
  );
}
