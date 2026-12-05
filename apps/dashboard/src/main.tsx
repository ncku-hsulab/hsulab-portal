import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "@/app/app";
import { QueryClientProvider } from "@tanstack/react-query";
import { MotionFeatures } from "@/lib/motion";
import { queryClient } from "@/lib/query-client";
import { lockZoomWhenInstalled } from "@/lib/app-zoom-lock";
import { installChunkRecovery, watchForNewRelease } from "@/lib/chunk-recovery";
import { reportRouteFailure } from "@/lib/route-diagnostics";
import { watchSlowAssets } from "@/lib/slow-requests";
import { captureInstallPrompt } from "@/features/device-setup/store";
import "@/styles/globals.css";

installChunkRecovery();
watchSlowAssets();
watchForNewRelease();
lockZoomWhenInstalled();
captureInstallPrompt();
window.addEventListener("vite:preloadError", (event) => {
  if ("payload" in event) reportRouteFailure(event.payload);
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <MotionFeatures>
        <App />
      </MotionFeatures>
    </QueryClientProvider>
  </StrictMode>,
);
