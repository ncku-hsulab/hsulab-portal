import { useSyncExternalStore } from "react";
import { isStandalone } from "@/lib/display-mode";
import { emptyMemory, readMemory, writeMemory, type SetupMemory } from "./model";

/** Chromium's install event; not in the DOM typings. */
export type InstallEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

/**
 * The device setup's shared state: whether the screen is open (the shell and the home card both
 * open it), the browser's deferred install sheet, and what this device remembers.
 */
type Snapshot = { open: boolean; prompt: InstallEvent | null; memory: SetupMemory };

let snapshot: Snapshot = { open: false, prompt: null, memory: emptyMemory };
const listeners = new Set<() => void>();

function set(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const listener of listeners) listener();
}

const storage = () => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
};

export function rememberDevice(change: Partial<SetupMemory>) {
  const memory = { ...snapshot.memory, ...change };
  writeMemory(storage(), memory);
  set({ memory });
}

/**
 * Called once at startup: Chromium fires `beforeinstallprompt` early, often before anyone is
 * signed in, so it is kept here until step 1 offers 安裝. Opening as the installed app (or the
 * browser reporting an install) is remembered, so a browser tab on the same device knows.
 */
export function captureInstallPrompt() {
  snapshot = { ...snapshot, memory: readMemory(storage()) };
  if (isStandalone() && !snapshot.memory.installed) rememberDevice({ installed: true });
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    set({ prompt: event as InstallEvent });
  });
  window.addEventListener("appinstalled", () => {
    set({ prompt: null });
    rememberDevice({ installed: true });
  });
}

/** Shows the browser's own install sheet; true when the person installed. */
export async function promptInstall(): Promise<boolean> {
  const prompt = snapshot.prompt;
  if (!prompt) return false;
  await prompt.prompt();
  const { outcome } = await prompt.userChoice;
  // The event is single-use either way.
  set({ prompt: null });
  if (outcome === "accepted") rememberDevice({ installed: true });
  return outcome === "accepted";
}

/** Where focus was when the screen opened; it goes back there (or to the page) on close. */
let opener: Element | null = null;

export function openDeviceSetup() {
  opener = document.activeElement;
  set({ open: true });
}

export function closeDeviceSetup() {
  set({ open: false });
  const target =
    opener instanceof HTMLElement && opener.isConnected && opener !== document.body
      ? opener
      : document.getElementById("main-content");
  opener = null;
  // After the dialog's own focus handling, which has no trigger to return to.
  window.setTimeout(() => target?.focus({ preventScroll: true }), 50);
}

export function useSetupStore(): Snapshot {
  return useSyncExternalStore(
    (onChange) => {
      listeners.add(onChange);
      return () => listeners.delete(onChange);
    },
    () => snapshot,
    () => snapshot,
  );
}
