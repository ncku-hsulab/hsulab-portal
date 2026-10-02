import { Check, Copy } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import type { Mailbox } from "@/features/mailbox/model";

/** Copies one mailbox address; the icon morphs to a check while the copy is fresh. */
export function CopyAddressButton({ address, className }: { address: string; className?: string }) {
  const reduced = useReducedMotion();
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(address);
      setCopied(true);
      toast.success(`已複製 ${address}`);
    } catch {
      toast.error("無法複製，請手動選取地址。");
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`複製 ${address}`}
      className={cn(
        "grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none pointer-coarse:size-10",
        className,
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.span
          key={copied ? "done" : "copy"}
          initial={reduced ? false : { opacity: 0, scale: 0.6 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, scale: 0.6 }}
          transition={{ duration: 0.16 }}
        >
          {copied ? (
            <Check className="size-3.5 text-success" aria-hidden />
          ) : (
            <Copy className="size-3.5" aria-hidden />
          )}
        </motion.span>
      </AnimatePresence>
    </button>
  );
}

/**
 * The address that delivers into the chosen mailbox, so members know what to hand out.
 * Shown for one real mailbox only; the mailbox column or picker lists every address.
 */
export function SelectedMailboxAddress({ mailbox }: { mailbox: Mailbox | undefined }) {
  if (!mailbox || mailbox.kind === "quarantine") return null;
  return (
    <p className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
      <span className="shrink-0">寄到</span>
      <span className="truncate font-mono text-foreground/85 select-all">{mailbox.address}</span>
      <span className="shrink-0">的信會出現在這裡</span>
      <CopyAddressButton address={mailbox.address} className="-my-1.5 size-7" />
    </p>
  );
}
