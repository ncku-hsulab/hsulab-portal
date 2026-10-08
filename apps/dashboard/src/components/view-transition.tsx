import { cn } from "@/lib/utils";
import {
  AnimatePresence,
  motion,
  useIsPresent,
  useReducedMotion,
  type Variants,
} from "motion/react";
import { forwardRef, useState, type ReactNode } from "react";

const variants: Variants = {
  enter: (direction: number) =>
    direction === 0 ? { opacity: 0, y: 8 } : { opacity: 0, x: 28 * direction },
  center: { opacity: 1, x: 0, y: 0 },
  exit: (direction: number) =>
    direction === 0
      ? { opacity: 0, transition: { duration: 0.08 } }
      : { opacity: 0, x: -28 * direction, transition: { duration: 0.14 } },
};
const fixedVariants: Variants = {
  enter: { opacity: 0 },
  center: { opacity: 1 },
  exit: { opacity: 0, transition: { duration: 0 } },
};
type SurfaceProps = {
  direction: number;
  viewportFixed?: boolean;
  className?: string;
  children: ReactNode;
  viewKey: string;
};

const Surface = forwardRef<HTMLDivElement, SurfaceProps>(function Surface(
  { direction, viewportFixed, className, children, viewKey },
  ref,
) {
  const reduced = useReducedMotion();
  const present = useIsPresent();
  return (
    <motion.div
      ref={ref}
      custom={direction}
      variants={reduced ? undefined : viewportFixed ? fixedVariants : variants}
      initial={reduced ? false : "enter"}
      animate="center"
      exit={reduced ? undefined : "exit"}
      transition={{ duration: reduced ? 0 : 0.26, ease: [0.22, 1, 0.36, 1] }}
      inert={!present}
      aria-hidden={!present || undefined}
      className={className}
      data-view-key={viewKey}
    >
      {children}
    </motion.div>
  );
});

/** Portal's hierarchy: forward from the right, back from the left, siblings rise. */
export function ViewTransition({
  viewKey,
  depth,
  children,
  viewportFixed = false,
  retainExit = true,
  sequential = false,
  className,
}: {
  viewKey: string;
  depth: number;
  children: ReactNode;
  viewportFixed?: boolean;
  /** Disable for a live router Outlet: retaining it would render the new route twice. */
  retainExit?: boolean;
  /** Pages: the old view leaves before the new one enters, as the deployed Portal does. */
  sequential?: boolean;
  className?: string;
}) {
  const [entry, setEntry] = useState({ key: viewKey, depth, direction: 0 });
  if (entry.key !== viewKey) {
    setEntry({ key: viewKey, depth, direction: Math.sign(depth - entry.depth) });
  }
  const surface = (
    <Surface
      key={viewKey}
      viewKey={viewKey}
      direction={entry.direction}
      viewportFixed={viewportFixed}
      // Narrow pages (a max-w-* className) sit in the middle of the shell, not against its left.
      className={cn("mx-auto w-full", className)}
    >
      {children}
    </Surface>
  );
  // No clipping here: pages may bleed into the shell's padding (full-width readers, save
  // bars). The shell's scroll area hides the sideways overflow of the slide instead.
  return (
    <div className="relative min-w-0">
      {retainExit ? (
        <AnimatePresence
          mode={sequential ? "wait" : "popLayout"}
          initial={false}
          custom={entry.direction}
        >
          {surface}
        </AnimatePresence>
      ) : (
        surface
      )}
    </div>
  );
}
