const KEY = "hsulab.reauth-return";

/** The re-verification dialog is about to leave the page for GitHub / Discord. */
export function markProviderReturn(): void {
  try {
    window.sessionStorage.setItem(KEY, "1");
  } catch {
    // Storage is off: the page comes back without the reminder.
  }
}

/** Whether this load follows such a round trip; true once. */
export function takeProviderReturn(): boolean {
  try {
    const marked = window.sessionStorage.getItem(KEY) !== null;
    window.sessionStorage.removeItem(KEY);
    return marked;
  } catch {
    return false;
  }
}
