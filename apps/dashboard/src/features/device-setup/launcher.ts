import { useEffect, useSyncExternalStore } from "react";
import { shouldAutoOpen } from "./model";
import { closeDeviceSetup, openDeviceSetup, rememberDevice } from "./store";
import type { useDeviceSetup } from "./use-device-setup";

type SetupState = ReturnType<typeof useDeviceSetup>;

/** A ceremony (signing, binding, 確認是你本人) or another dialog is on screen. */
const ceremonyOnScreen = () =>
  document.querySelector("[data-focus-layout]") !== null ||
  document.querySelector('[role="dialog"], [role="alertdialog"]') !== null;

/** Watches the page for ceremonies and dialogs; only while `watch`, so idle pages pay nothing. */
function useCeremonyOnScreen(watch: boolean) {
  return useSyncExternalStore(
    (onChange) => {
      if (!watch) return () => undefined;
      const observer = new MutationObserver(onChange);
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributeFilter: ["data-focus-layout", "data-state"],
      });
      return () => observer.disconnect();
    },
    () => watch && ceremonyOnScreen(),
    () => false,
  );
}

/** Long enough for a route ceremony reached by a link to load and take the screen first. */
const settleMs = 1200;

/**
 * Opens 設定這台裝置 by itself once per device, after sign-in, when something is left to do.
 * Never over a ceremony or dialog (`blocked` adds the shell's own reasons: an app's sign-in
 * continuing, the tour); it waits until the screen has been clear for a moment. A ceremony that
 * takes the screen while it is open closes it, and it comes back once that ceremony is over.
 */
export function useDeviceSetupLauncher(setup: SetupState, blocked: boolean) {
  const due = shouldAutoOpen(setup.plan, setup.memory, false);
  const ceremony = useCeremonyOnScreen(due || setup.open);
  const ceremonyRoute = ceremony && document.querySelector("[data-focus-layout]") !== null;
  const ready = shouldAutoOpen(setup.plan, setup.memory, blocked || ceremony);
  useEffect(() => {
    if (!ready) return;
    const timer = window.setTimeout(() => {
      if (ceremonyOnScreen()) return;
      rememberDevice({ shown: true });
      openDeviceSetup();
    }, settleMs);
    return () => window.clearTimeout(timer);
  }, [ready]);
  useEffect(() => {
    if (!setup.open || !ceremonyRoute) return;
    closeDeviceSetup();
    rememberDevice({ shown: false });
  }, [setup.open, ceremonyRoute]);
}

/** The tour's offer waits while this device's setup is due or open on this visit. */
export const setupHoldsTour = (setup: SetupState) =>
  setup.open || (!setup.memory.shown && (setup.plan.pending || !setup.plan.complete));
