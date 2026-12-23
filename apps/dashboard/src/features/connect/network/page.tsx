import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { Footnote } from "@ncku-hsulab/ui/list";
import type { ConnectNav } from "../connect-page";
import { openConnectStream, type LiveStatus } from "../api/live";
import type { Machine } from "../api/types";
import { useConnect } from "../lib/query";
import { loadMachines, machinesKey } from "../machines/machines-query";
import { ownComputers } from "../machines/shared-access";
import { newDraft } from "../requests/draft";
import { useRequestSheet } from "../requests/request-sheet";
import { graphOf, useNetwork, type NetworkSnapshot } from "./model";
import { NetworkMap } from "./map";

const counter = z.number().nonnegative();
const snapshot = z.object({
  truncated: z.boolean().optional(),
  items: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      path: z.enum(["direct", "lan", "relay", "unknown"]),
      txBytes: counter,
      rxBytes: counter,
      txBps: counter,
      rxBps: counter,
      at: z.iso.datetime({ offset: true }),
    }),
  ),
});
function NetworkContent({ network, nav }: { network: NetworkSnapshot; nav: ConnectNav }) {
  const graph = useMemo(() => graphOf(network), [network]);
  const [traffic, setTraffic] = useState<z.infer<typeof snapshot>>({ items: [] });
  const [status, setStatus] = useState<LiveStatus>({ kind: "connecting" });
  const request = useRequestSheet((sent) => nav.go({ name: "request", id: sent.id }));
  const [machines] = useConnect(machinesKey("mine"), loadMachines("mine"));
  const items = machines.status === "ready" ? machines.value.items : [];
  useEffect(() => {
    let stop: (() => void) | undefined;
    const sync = () => {
      stop?.();
      stop = undefined;
      setTraffic({ items: [] });
      if (document.visibilityState !== "visible") return;
      stop = openConnectStream("/mesh-network/live", "traffic", (raw) => snapshot.parse(raw), {
        onSample: setTraffic,
        onStatus: (next) => {
          if (next.kind !== "live") setTraffic({ items: [] });
          setStatus(next);
        },
      });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      stop?.();
    };
  }, []);
  return (
    <>
      {status.kind === "failed" || status.kind === "stalled" ? (
        <Footnote>即時流量暫時無法取得，仍可查看誰能連線。</Footnote>
      ) : traffic.truncated ? (
        <Footnote>目前只顯示部分連線的流量。</Footnote>
      ) : null}
      <NetworkMap
        {...graph}
        traffic={traffic.items}
        onMachine={(id) => {
          const machine = network.nodes.find((n) => n.id === id);
          if (machine?.canOpen)
            nav.go({ name: "machine", machine: machine.name, page: "overview" });
        }}
        requestFor={(from, to) => {
          const target = requestable(items, from.id, to.id);
          return target && (() => request.ask(target, newDraft(target.permissions)));
        }}
        onAdd={() => nav.go({ name: "add" })}
      />
      {request.sheet}
    </>
  );
}
/**
 * The lab machine that access may be asked for: from one of the viewer's own computers, to a
 * machine they do not sign for and still lack something on. Pure, for tests.
 */
export function requestable(
  machines: readonly Machine[],
  from: string,
  to: string,
): Machine | undefined {
  if (!ownComputers(machines).some((machine) => machine.id === from)) return undefined;
  return machines.find(
    (machine) =>
      machine.id === to &&
      machine.kind === "LAB" &&
      !machine.canSign &&
      !(machine.permissions.includes("SSH") && machine.permissions.includes("FORWARD")),
  );
}

export function NetworkPage({ nav }: { nav: ConnectNav }) {
  const [network, retry] = useNetwork();
  return (
    <PageState
      status={network.status}
      message={network.status === "error" ? network.message : undefined}
      onRetry={retry}
      skeleton={<ListSkeleton variant="two-line" rows={4} />}
    >
      {network.status === "ready" && <NetworkContent network={network.value} nav={nav} />}
    </PageState>
  );
}
