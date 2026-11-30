import { Share, SquarePlus, X } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { isStandalone } from "@/lib/display-mode";
import { cn } from "@/lib/utils";
import {
  installOffer,
  installPlatform,
  isIosSafari,
  readInstallDismissed,
  writeInstallDismissed,
  type InstallPlatform,
} from "./install";

/** Chromium's install event; not in the DOM typings. */
type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * Suggests adding the portal to the home screen, on phones and tablets only: Chromium's own
 * install sheet when the browser offers one, two short steps on iOS. Gone once installed or
 * closed (remembered on this device), and it waits while `hidden` (the tour is offered or
 * running), a menu or sheet is open, or a ceremony step fills the screen.
 */
export function InstallPrompt({ hidden }: { hidden: boolean }) {
  const reduced = useReducedMotion();
  const [platform, setPlatform] = useState<InstallPlatform>("other");
  const [safari, setSafari] = useState(false);
  const [deferred, setDeferred] = useState<InstallEvent | null>(null);
  const [ready, setReady] = useState(false);
  const [closed, setClosed] = useState(false);

  useEffect(() => {
    if (isStandalone() || readInstallDismissed(window.localStorage)) return;
    const detected = installPlatform(navigator.userAgent, navigator.maxTouchPoints);
    // oxlint-disable-next-line react/set-state-in-effect -- the device is only known in the browser
    setPlatform(detected);
    setSafari(isIosSafari(navigator.userAgent));
    // Let the page settle first; the suggestion is never the first thing to move.
    const timer = window.setTimeout(() => setReady(true), 1500);
    const onPrompt = (event: Event) => {
      event.preventDefault();
      setDeferred(event as InstallEvent);
    };
    const onInstalled = () => setClosed(true);
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const offer = ready
    ? installOffer({ platform, standalone: false, dismissed: closed, canPrompt: deferred !== null })
    : null;

  const dismiss = () => {
    writeInstallDismissed(window.localStorage);
    setClosed(true);
  };
  const install = async () => {
    if (!deferred) return;
    await deferred.prompt();
    const { outcome } = await deferred.userChoice;
    setDeferred(null);
    if (outcome === "accepted") setClosed(true);
  };

  return (
    <AnimatePresence>
      {offer && !hidden && (
        <motion.aside
          aria-labelledby="install-title"
          initial={reduced ? { opacity: 0 } : { opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, y: 12, transition: { duration: 0.16 } }}
          transition={reduced ? { duration: 0.15 } : { duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          className={cn(
            "fixed inset-x-3 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] z-40 flex items-start gap-3.5 rounded-3xl bg-card py-4 pr-3 pl-4 shadow-float sm:right-4 sm:left-auto sm:w-[22rem] lg:bottom-6",
            "[body:has([role=dialog][data-state=open])_&]:hidden [body:has([role=menu][data-state=open])_&]:hidden",
            // Not over a confirmation or binding step (the shell's focus layout).
            "[body:has([data-focus-layout])_&]:hidden",
          )}
        >
          <img src="/app/icon-192.png" alt="" className="size-11 shrink-0 rounded-[12px]" />
          <div className="min-w-0 flex-1 pt-0.5">
            <p id="install-title" className="text-[15px] font-semibold break-keep wrap-anywhere">
              把單一入口加到主畫面
            </p>
            {offer === "prompt" ? (
              <>
                <p className="mt-1 text-[13.5px] leading-[1.6] break-keep wrap-anywhere text-muted-foreground">
                  之後從主畫面點一下就能打開。
                </p>
                <Button
                  className="mt-3 h-10 rounded-full px-5 pointer-coarse:h-11"
                  onClick={() => void install()}
                >
                  安裝
                </Button>
              </>
            ) : (
              <p className="mt-1 text-[13.5px] leading-[1.75] break-keep wrap-anywhere text-muted-foreground">
                點{safari ? "下方工具列的" : "網址列旁的"}
                <Share
                  className="mx-0.5 inline size-[15px] -translate-y-px text-foreground"
                  aria-hidden
                />
                「分享」，再選
                <SquarePlus
                  className="mx-0.5 inline size-[15px] -translate-y-px text-foreground"
                  aria-hidden
                />
                「加入主畫面」。
              </p>
            )}
          </div>
          <button
            type="button"
            aria-label="不用了，不再提示"
            onClick={dismiss}
            className="-mt-1 grid size-9 shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground pointer-coarse:size-10"
          >
            <X className="size-4" aria-hidden />
          </button>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}
