import { Loader2 } from "lucide-react";
import { useSyncExternalStore, type FormEvent, type ReactNode } from "react";
import { InfoTip } from "@/components/info-tip";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

const wide = "(min-width: 640px)";
function subscribe(change: () => void) {
  const query = window.matchMedia(wide);
  query.addEventListener("change", change);
  return () => query.removeEventListener("change", change);
}
/** Side sheet on wide screens, bottom sheet on phones. */
export function useSheetSide(): "right" | "bottom" {
  return useSyncExternalStore(
    subscribe,
    () => (window.matchMedia(wide).matches ? "right" : "bottom"),
    () => "right",
  );
}

/**
 * A short task on top of the page: edit a few fields, review something, then act. It closes
 * with ✕ or 取消 only, never by a stray tap outside, so typed input is not lost.
 */
export function EditSheet({
  open,
  onOpenChange,
  title,
  info,
  description,
  children,
  submitLabel,
  busy = false,
  disabled = false,
  error,
  onSubmit,
  footer,
  tour,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  info?: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  /** Without it the sheet has no primary action (custom `footer`, or read-only). */
  submitLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  error?: string;
  onSubmit?: () => void;
  footer?: ReactNode;
  /** A `data-tour` anchor on the sheet (a tour waits for it to open and close). */
  tour?: string;
}) {
  const side = useSheetSide();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!busy && !disabled) onSubmit?.();
  }
  return (
    <Sheet open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <SheetContent
        side={side}
        data-tour={tour}
        onInteractOutside={(event) => event.preventDefault()}
        className={cn(
          "gap-0 border-0 p-0",
          side === "right"
            ? "w-full sm:max-w-md"
            : "max-h-[92dvh] rounded-t-[28px] pb-[env(safe-area-inset-bottom)]",
        )}
      >
        <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
          <SheetHeader className="px-5 pt-5 pb-3">
            {side === "bottom" && (
              <span aria-hidden className="mx-auto -mt-2 mb-2 h-1 w-10 rounded-full bg-muted" />
            )}
            <SheetTitle className="pr-8 text-[19px]">
              {title}
              {info && <InfoTip label={title}>{info}</InfoTip>}
            </SheetTitle>
            {description ? (
              <SheetDescription className="text-[13px]">{description}</SheetDescription>
            ) : (
              <SheetDescription className="sr-only">{title}</SheetDescription>
            )}
          </SheetHeader>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-1 pb-5">
            {children}
          </div>
          {(submitLabel || footer || error) && (
            <SheetFooter className="border-t border-border px-5 py-3">
              {error && (
                <p role="alert" className="text-sm text-destructive">
                  {error}
                </p>
              )}
              {footer ?? (
                <div className="flex items-center justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-11 rounded-full"
                    disabled={busy}
                    onClick={() => onOpenChange(false)}
                  >
                    取消
                  </Button>
                  {submitLabel && (
                    <Button
                      type="submit"
                      className="h-11 min-w-28 rounded-full"
                      disabled={busy || disabled}
                    >
                      {busy && <Loader2 className="animate-spin" />}
                      {submitLabel}
                    </Button>
                  )}
                </div>
              )}
            </SheetFooter>
          )}
        </form>
      </SheetContent>
    </Sheet>
  );
}
