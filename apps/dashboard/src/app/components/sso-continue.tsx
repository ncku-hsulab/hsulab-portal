import { ArrowRight, KeyRound } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";

/** Shown when the portal was opened by an app's sign-in: one clear way back to it. */
export function SsoContinue({ href }: { href: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.section
      aria-label="單一登入"
      initial={reduced ? false : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="relative mb-6 flex flex-col gap-4 overflow-hidden rounded-2xl bg-primary p-5 text-primary-foreground sm:flex-row sm:items-center sm:justify-between sm:p-6"
    >
      <span className="flex items-start gap-3.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary-foreground/12 ring-1 ring-primary-foreground/20">
          <KeyRound className="size-[18px]" aria-hidden />
        </span>
        <span>
          <span className="block font-semibold">繼續登入應用</span>
          <span className="mt-0.5 block text-sm text-primary-foreground/75">
            你已登入單一入口，可以回到剛才要求登入的應用。
          </span>
        </span>
      </span>
      <a
        href={href}
        className="inline-flex h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-marker px-5 text-sm font-semibold text-foreground transition-transform hover:-translate-y-px active:scale-[0.98]"
      >
        繼續前往應用
        <ArrowRight className="size-4" aria-hidden />
      </a>
    </motion.section>
  );
}
