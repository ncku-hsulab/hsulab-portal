import { MotionGlobalConfig } from "motion/react";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/app/app";
import { QueryClientProvider } from "@tanstack/react-query";
import { MotionFeatures } from "@ncku-hsulab/ui/lib/motion";
import { queryClient } from "@/lib/query-client";
import { lockZoomWhenInstalled } from "@/lib/app-zoom-lock";
import { retainKeyboardViewport } from "@ncku-hsulab/ui/lib/keyboard-viewport";
import { installChunkRecovery, watchForNewRelease } from "@/lib/chunk-recovery";
import { reportRouteFailure } from "@/lib/route-diagnostics";
import { watchSlowAssets } from "@/lib/slow-requests";
import { installNavigation } from "@ncku-hsulab/ui/navigation/history";
import { captureInstallPrompt } from "@/features/device-setup/store";
import { legacyDocsUrl } from "@/features/docs/links";
import "@/styles/globals.css";

// DEV ONLY: `?skipMotion=1` (kept for the tab) finishes every animation at once, for checking
// flows in a background browser tab, where animation frames do not run.
if (import.meta.env.DEV) {
  const skip = new URLSearchParams(window.location.search).get("skipMotion");
  if (skip !== null) sessionStorage.setItem("skipMotion", skip);
  if (sessionStorage.getItem("skipMotion") === "1") MotionGlobalConfig.skipAnimations = true;
}

// The old in-app 說明 moved to the docs site (2026-12-07): leave before anything starts. The
// server redirects the same paths; this covers the dev server and an installed app's cache.
const docs = legacyDocsUrl(window.location.pathname, window.location.hash);
if (docs) window.location.replace(docs);

// First: it names history entries and hears popstate before the app does.
installNavigation();
installChunkRecovery();
watchSlowAssets();
watchForNewRelease();
lockZoomWhenInstalled();
// Every sheet and dialog rides on the software keyboard (lib/keyboard-viewport).
retainKeyboardViewport();
captureInstallPrompt();
window.addEventListener("vite:preloadError", (event) => {
  if ("payload" in event) reportRouteFailure(event.payload);
});

if (!docs)
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <MotionFeatures>
          <App />
        </MotionFeatures>
      </QueryClientProvider>
    </StrictMode>,
  );
