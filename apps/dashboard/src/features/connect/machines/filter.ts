import type { Machine } from "../api/types";

/** 機器 list toolbar state, kept in the URL query (`?q=gpu&state=online&kind=LAB&sort=seen`). */
export type MachineQuery = {
  q: string;
  state: "all" | "online" | "offline";
  kind: "all" | "PERSONAL" | "LAB";
  sort: "name" | "seen" | "state";
};

export const machineQueryDefaults: MachineQuery = {
  q: "",
  state: "all",
  kind: "all",
  sort: "name",
};

const lastSeen = (machine: Machine) =>
  machine.online ? Number.POSITIVE_INFINITY : Date.parse(machine.lastOnlineAt ?? "") || 0;

/** The machines a toolbar state shows, in its order. Search matches name, host, OS and owner. */
export function filterMachines(machines: readonly Machine[], query: MachineQuery): Machine[] {
  const words = query.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = machines.filter((machine) => {
    if (query.state === "online" && !machine.online) return false;
    if (query.state === "offline" && machine.online) return false;
    if (query.kind !== "all" && machine.kind !== query.kind) return false;
    const text = [machine.name, machine.hostname, machine.os, machine.ownerName]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return words.every((word) => text.includes(word));
  });
  const byName = (a: Machine, b: Machine) => a.name.localeCompare(b.name);
  return shown.sort((a, b) =>
    query.sort === "seen"
      ? lastSeen(b) - lastSeen(a) || byName(a, b)
      : query.sort === "state"
        ? Number(b.online) - Number(a.online) || byName(a, b)
        : byName(a, b),
  );
}

/** Whether anything narrows the list (for 「清除篩選」 and the empty-result copy). */
export const isNarrowed = (query: MachineQuery) =>
  query.q.trim() !== "" || query.state !== "all" || query.kind !== "all";
