const storageKey = "hsulab:recovered-build";

export function isChunkLoadError(error: unknown): boolean {
  return (
    error instanceof Error &&
    /dynamically imported module|Importing a module script failed|Failed to load module script|Unable to preload CSS|Load failed/i.test(
      error.message,
    )
  );
}

/** Reload only for a different build, once for that build; never replay API writes. */
export async function recoverChangedBuild({
  currentEntry,
  loadEntry,
  storage,
  reload,
}: {
  currentEntry: string | null;
  loadEntry: () => Promise<string | null>;
  storage: Pick<Storage, "getItem" | "setItem">;
  reload: () => void;
}): Promise<boolean> {
  if (!currentEntry) return false;
  try {
    const latest = await loadEntry();
    if (!latest || latest === currentEntry || storage.getItem(storageKey) === latest) return false;
    storage.setItem(storageKey, latest);
    reload();
    return true;
  } catch {
    // Offline, disabled storage or maintenance: leave navigation and manual retry available.
    return false;
  }
}

function entry(document: Document): string | null {
  const src = document.querySelector('script[type="module"][src]')?.getAttribute("src");
  return src ? new URL(src, window.location.origin).href : null;
}

let recovering: Promise<boolean> | undefined;

export function recoverChunkLoad(): Promise<boolean> {
  recovering ??= recoverChangedBuild({
    currentEntry: entry(document),
    loadEntry: async () => {
      const response = await fetch("/", {
        cache: "no-store",
        headers: { Accept: "text/html" },
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return null;
      return entry(new DOMParser().parseFromString(await response.text(), "text/html"));
    },
    storage: {
      getItem: (key) => window.sessionStorage.getItem(key),
      setItem: (key, value) => window.sessionStorage.setItem(key, value),
    },
    reload: () => window.location.reload(),
  }).finally(() => {
    recovering = undefined;
  });
  return recovering;
}

export function installChunkRecovery(): void {
  window.addEventListener("vite:preloadError", () => {
    void recoverChunkLoad();
  });
}
