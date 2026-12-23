import { listMachines } from "../api/client";
import type { MachineScope } from "../views";

/** The query key of a scope's list; 我的 and 分享給我 are one read (the person's view). */
export const machinesKey = (scope: MachineScope) => ["machines", scope === "all" ? "all" : "mine"];
export const loadMachines = (scope: MachineScope) => (signal: AbortSignal) =>
  listMachines(scope === "all" ? "all" : "mine", signal);
