import { lazy, Suspense, useCallback, useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { getMachine } from "../api/client";
import type { MachineDetail } from "../api/types";
import { STREAM_DOWN_REFRESH_MS, useConnect } from "../lib/query";
import { readNetwork, type NetworkSnapshot } from "../network/model";
import { checkUrlAccess, type UrlTarget } from "./url-access";

// The signing half loads only when something has to be signed.
const UrlAccessSheet = lazy(() =>
  import("./url-access-sheet").then((module) => ({ default: module.UrlAccessSheet })),
);

export type UrlFacts = { machines: ReadonlyMap<string, MachineDetail>; network: NetworkSnapshot };

/**
 * What Connect knows about the URLs of these machines, for `urlState`; null until it is read. The
 * network is read after the machines: a route the machine lists is then in it too, so a port that
 * is missing there is really missing.
 */
export function useUrlFacts(machineIds: readonly string[]): UrlFacts | null {
  const ids = [...new Set(machineIds)].sort();
  const [facts] = useConnect(
    ["url-facts", ...ids],
    async (signal) => {
      const read = await Promise.all(ids.map((id) => getMachine(id, signal).catch(() => null)));
      const machines = new Map(read.flatMap((item) => (item ? [[item.id, item] as const] : [])));
      return { machines, network: await readNetwork(signal) };
    },
    { enabled: ids.length > 0, fallbackMs: STREAM_DOWN_REFRESH_MS },
  );
  return facts.status === "ready" ? facts.value : null;
}

type Ready = (allowed: boolean) => void;

/**
 * 允許使用對外網址, wherever it is asked for: a new or moved URL, a service's switch, 還差一步.
 * `allow` reads what is missing, opens the one sheet when something is, and calls `onReady` once
 * nothing is (at once when nothing was). Leaving the sheet never calls it. It rejects when the
 * check itself fails. Someone who may not sign goes on too (`allowed` is then false): there is
 * nothing for them to finish here.
 */
export function useUrlAccess() {
  const [request, setRequest] = useState<{ target: UrlTarget; onReady: Ready } | null>(null);
  const allow = useCallback(async (target: UrlTarget, onReady: Ready) => {
    const { missing, canSign } = await checkUrlAccess(target);
    if (canSign && missing.length) setRequest({ target, onReady });
    else onReady(canSign);
  }, []);
  const close = () => setRequest(null);
  return {
    allow,
    sheet: request && (
      <Suspense>
        <UrlAccessSheet
          target={request.target}
          onClose={close}
          onDone={() => {
            close();
            request.onReady(true);
          }}
        />
      </Suspense>
    ),
  };
}

/** `useUrlAccess` for a page's own switch or row: says how it went and shows the check's failure. */
export function useAllowUrl() {
  const { allow, sheet } = useUrlAccess();
  const [busy, setBusy] = useState(false);
  async function start(target: UrlTarget, done?: () => void) {
    if (busy) return;
    setBusy(true);
    try {
      await allow(target, (allowed) => {
        if (!allowed) return void toast.error("只有能簽署這台機器的人可以允許。");
        toast.success(`已允許 ${target.service} 使用對外網址`);
        done?.();
      });
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法讀取機器的設定。"));
    } finally {
      setBusy(false);
    }
  }
  return { start, busy, sheet };
}
