import { useQueries } from "@tanstack/react-query";
import { getUser } from "@/api/client";
import type { Machine } from "../api/types";

/**
 * Whether a personal machine's owner is no longer an active Portal account. Nothing is stored:
 * the owner's Portal status is read when the console shows the machine (管理主控台 only). An
 * owner whose status is not known yet is not flagged.
 */
export function ownerDisabledOf(
  machine: Pick<Machine, "kind" | "ownerUserId">,
  statuses: ReadonlyMap<string, string>,
): boolean {
  if (machine.kind !== "PERSONAL" || !machine.ownerUserId) return false;
  const status = statuses.get(machine.ownerUserId);
  return status !== undefined && status !== "ACTIVE";
}

/** Reads each distinct personal owner's status once; returns the check for one machine. */
export function useOwnerDisabled(machines: Machine[], enabled: boolean) {
  const owners = [
    ...new Set(
      machines
        .filter((machine) => machine.kind === "PERSONAL" && machine.ownerUserId)
        .map((machine) => machine.ownerUserId!),
    ),
  ];
  const results = useQueries({
    queries: owners.map((id) => ({
      queryKey: ["admin", "users", id, "status"],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        getUser(id, signal).then((user) => user.status),
      enabled,
      staleTime: 60_000,
    })),
  });
  const statuses = new Map<string, string>();
  owners.forEach((id, index) => {
    const status = results[index]?.data;
    if (typeof status === "string") statuses.set(id, status);
  });
  return (machine: Pick<Machine, "kind" | "ownerUserId">) => ownerDisabledOf(machine, statuses);
}
