import { useMemo, useState } from "react";
import { getMachine } from "../api/client";
import type { Machine, MachineDetail } from "../api/types";
import { STREAM_DOWN_REFRESH_MS, useConnect, useConnectAll } from "../lib/query";
import { loadMachines, machinesKey } from "../machines/machines-query";
import { useNetwork, type NetworkSnapshot } from "../network/model";
import { machinesToRead, staysShown, usableMachines, type UsableMachine } from "./usable";

export type Usable = {
  machines: readonly Machine[];
  network: NetworkSnapshot;
  usable: UsableMachine[];
};

/**
 * One machine as 服務 shows it, from its own page: what I can use there. Null until the network
 * answered; a machine I can use nothing on has no services.
 */
export function useMachineServices(machine: MachineDetail): UsableMachine | null {
  const [network] = useNetwork();
  const [machines] = useConnect(machinesKey("mine"), loadMachines("mine"));
  const snapshot = network.status === "ready" ? network.value : null;
  const items = machines.status === "ready" ? machines.value.items : null;
  return useMemo(() => {
    if (!snapshot || !items) return null;
    const node = snapshot.nodes.find((item) => item.id === machine.id);
    const found = usableMachines(items, snapshot, new Map([[machine.id, machine]])).find(
      (item) => item.id === machine.id,
    );
    return (
      found ?? {
        id: machine.id,
        name: machine.name,
        kind: machine.kind,
        owner: machine.kind === "LAB" ? "實驗室" : (machine.ownerName ?? ""),
        mine: machine.mine,
        online: node?.online ?? machine.online,
        lastSeen: 0,
        address: node?.address ?? null,
        canOpen: true,
        os: machine.os,
        detail: machine,
        services: [],
        from: [],
      }
    );
  }, [snapshot, items, machine]);
}

const none: Machine[] = [];

/**
 * What I can use, from the machine list, the network, and the page of each machine I may open (the
 * names of its services and my logins are only there). The first look waits for all of them, so a row
 * never changes its name under a finger; after that the content stays (`staysShown`). A machine
 * whose page failed shows its ports.
 */
export function useUsable(): {
  status: "loading" | "ready" | "error";
  message?: string;
  value: Usable | null;
  retry: () => void;
} {
  const [machines, reload] = useConnect(machinesKey("mine"), loadMachines("mine"), {
    fallbackMs: STREAM_DOWN_REFRESH_MS,
  });
  const [network, reloadNetwork] = useNetwork();
  const items = machines.status === "ready" ? machines.value.items : none;
  const snapshot = network.status === "ready" ? network.value : null;
  const read = useMemo(
    () => (snapshot ? machinesToRead(items, snapshot) : none),
    [items, snapshot],
  );
  const details = useConnectAll<MachineDetail>(
    read.map(({ id }) => ({ key: ["machine", id], load: (signal) => getMachine(id, signal) })),
  );
  const usable = useMemo(
    () =>
      snapshot
        ? usableMachines(items, snapshot, new Map(details.values.map((item) => [item.id, item])))
        : [],
    [items, snapshot, details.values],
  );
  const failed =
    machines.status === "error" ? machines : network.status === "error" ? network : null;
  const [shown, setShown] = useState(false);
  const ready = staysShown(
    shown,
    snapshot !== null && machines.status === "ready",
    details.pending,
  );
  if (ready && !shown) setShown(true);
  return {
    status: failed ? "error" : ready ? "ready" : "loading",
    message: failed?.message,
    value: ready && snapshot ? { machines: items, network: snapshot, usable } : null,
    retry: () => {
      if (machines.status === "error") reload();
      if (network.status === "error") reloadNetwork();
    },
  };
}
