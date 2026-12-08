import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { MotionFeatures } from "@ncku-hsulab/ui/lib/motion";
import { TerminalApp } from "./terminal-app";
import { parseTerminalParams } from "./url";

/** Renders the terminal document; loaded by main.ts once constructed styles are in place. */
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <MotionFeatures>
      <TerminalApp params={parseTerminalParams(window.location.search)} />
    </MotionFeatures>
  </StrictMode>,
);
