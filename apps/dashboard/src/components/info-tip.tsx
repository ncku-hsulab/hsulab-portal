import { Info } from "lucide-react";
import { Popover } from "radix-ui";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A quiet ⓘ that keeps explanations out of the way until asked for. A popover (not a hover
 * tooltip), so it opens by tap on phones and by click or keyboard elsewhere.
 */
export function InfoTip({
  label,
  children,
  className,
}: {
  /** What the explanation is about, for screen readers ("關於…"). */
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label={`關於${label}`}
          className={cn(
            "relative inline-grid size-6 shrink-0 place-items-center rounded-full align-middle text-muted-foreground transition-colors before:absolute before:-inset-2.5 before:content-[''] hover:bg-muted hover:text-foreground data-[state=open]:bg-muted data-[state=open]:text-foreground",
            className,
          )}
        >
          <Info className="size-3.5" aria-hidden />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="bottom"
          align="start"
          sideOffset={6}
          collisionPadding={12}
          className="z-50 max-w-[min(18rem,calc(100vw-1.5rem))] rounded-xl bg-foreground px-3.5 py-2.5 text-[13px] leading-relaxed font-normal text-background shadow-lg outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"
        >
          {children}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
