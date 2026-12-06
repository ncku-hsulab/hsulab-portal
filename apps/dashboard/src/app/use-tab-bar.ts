import { useState } from "react";
import { toast } from "sonner";
import { saveTabBar } from "@/api/client";
import type { TabBar, TabBarUpdate } from "@/api/contract";
import { errorMessage } from "@/lib/errors";

const DEFAULT: TabBar = { workspace: [], console: [] };

/**
 * The person's tab bar choice. It arrives with GET /me (the dashboard only renders once /me has
 * answered), so the bar is right on the first frame; a change shows at once and is saved, and
 * goes back if the save fails.
 */
export function useTabBar(fromServer: TabBar | undefined) {
  const [state, setState] = useState({ source: fromServer, bar: fromServer ?? DEFAULT });
  // A newer /me (another device changed it): it wins.
  if (state.source !== fromServer) setState({ source: fromServer, bar: fromServer ?? DEFAULT });

  async function save(update: TabBarUpdate) {
    const previous = state.bar;
    setState((current) => ({ ...current, bar: { ...current.bar, [update.context]: update.tabs } }));
    try {
      const saved = await saveTabBar(update);
      setState((current) => ({ ...current, bar: saved }));
    } catch (failure) {
      setState((current) => ({ ...current, bar: previous }));
      toast.error(errorMessage(failure, "無法儲存分頁列，請稍後再試。"));
    }
  }
  return { bar: state.bar, save };
}
