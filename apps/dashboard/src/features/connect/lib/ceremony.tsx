import { Dialog as DialogPrimitive } from "radix-ui";
import { FocusScreen } from "@ncku-hsulab/ui/focus-screen";
import { fromTourNote } from "@/features/tours/note-guard";
import { createContext, useEffect, useRef, type ReactNode } from "react";

/*
 * Hosts for ceremony screens (`ceremony-stage.tsx`): Esc handling for route ceremonies, and a
 * full-screen dialog for ceremonies that open over a page (the review and signing step of a
 * change started from a side sheet or a list). While `busy`, nothing dismisses the overlay.
 */

/** True inside `CeremonyOverlay`: the dialog owns Esc, focus and the title. */
export const OverlayContext = createContext(false);

/** Esc does what the exit does, unless a dialog or menu of its own is open. */
export function useCeremonyEscape(onEscape: (() => void) | undefined, enabled: boolean) {
  const latest = useRef(onEscape);
  useEffect(() => {
    latest.current = onEscape;
  });
  useEffect(() => {
    if (!enabled) return;
    const listener = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !latest.current) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      latest.current();
    };
    document.addEventListener("keydown", listener);
    return () => document.removeEventListener("keydown", listener);
  }, [enabled]);
}

/**
 * A ceremony over the current page. `onCancel` is the step's exit (and Esc). It enters and
 * leaves like every focus screen; `fade` (the default) leaves the rise to the ceremony stage's
 * own choreography, while a screen without one (開始使用) passes false for the gentle scale.
 */
export function CeremonyOverlay({
  open,
  busy,
  onCancel,
  fade = true,
  children,
}: {
  open: boolean;
  busy: boolean;
  onCancel: () => void;
  fade?: boolean;
  children: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // Esc while signing does nothing; otherwise it closes through onOpenChange (the exit).
          onEscapeKeyDown={(event) => busy && event.preventDefault()}
          onOpenAutoFocus={(event) => event.preventDefault()}
          onInteractOutside={(event) => fromTourNote(event.target) && event.preventDefault()}
          asChild
        >
          <FocusScreen
            fade={fade}
            className="fixed inset-0 z-50 overflow-x-hidden overflow-y-auto overscroll-contain bg-background outline-none"
          >
            <OverlayContext.Provider value>{children}</OverlayContext.Provider>
          </FocusScreen>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/** The overlay's heading as its dialog title. */
export const dialogTitle = (heading: ReactNode) => (
  <DialogPrimitive.Title asChild>{heading}</DialogPrimitive.Title>
);
