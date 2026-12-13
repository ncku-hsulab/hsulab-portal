import { Check, ChevronDown, Copy } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { Popover, PopoverContent, PopoverTrigger } from "@ncku-hsulab/ui/popover";
import type { Mailbox, MailMessage } from "@/features/mailbox/model";

export function MessageAddresses({
  message,
  mailboxLabel,
}: {
  message: MailMessage;
  mailboxLabel: string;
}) {
  const [open, setOpen] = useState(false);
  const reduced = useReducedMotion();
  const sender = message.from.name || message.from.address;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className="-mx-1 flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-1 text-left hover:bg-muted focus-inset"
        >
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{sender}</span>
            <span className="block truncate text-xs text-muted-foreground">
              寄給 {mailboxLabel || message.recipient}
            </span>
          </span>
          <m.span
            aria-hidden
            className="shrink-0 text-muted-foreground"
            initial={false}
            animate={{ rotate: open ? 180 : 0 }}
            transition={{ duration: reduced ? 0 : 0.16 }}
          >
            <ChevronDown className="size-4" />
          </m.span>
          <span className="sr-only">信件地址</span>
        </button>
      </PopoverTrigger>
      <PopoverContent
        aria-label="信件地址"
        align="start"
        className="max-h-(--radix-popover-content-available-height) w-80 max-w-[calc(100vw-24px)] overflow-y-auto p-1"
      >
        <dl className="divide-y divide-border">
          {[
            { label: "寄件人", address: message.from.address },
            { label: "收件人", address: message.recipient },
          ].map(({ label, address }) => (
            <div
              key={label}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 px-3 py-2.5"
            >
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd data-selectable="" className="col-start-1 text-sm [overflow-wrap:anywhere]">
                <bdi>{address}</bdi>
              </dd>
              <dd className="col-start-2 row-span-2 row-start-1">
                <CopyAddressButton address={address} />
              </dd>
            </div>
          ))}
        </dl>
      </PopoverContent>
    </Popover>
  );
}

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
        "grid size-8 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-inset pointer-coarse:size-10",
        className,
      )}
    >
      <AnimatePresence mode="popLayout" initial={false}>
        <m.span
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
        </m.span>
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
    <span className="flex min-w-0 items-center gap-1">
      <span className="shrink-0">寄到</span>
      <span className="truncate font-mono text-foreground/85 select-all">{mailbox.address}</span>
      <span className="shrink-0">的信會出現在這裡</span>
      <CopyAddressButton address={mailbox.address} className="-my-1.5 size-7" />
    </span>
  );
}
