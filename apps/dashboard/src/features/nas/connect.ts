import { z } from "zod";
import type { DesktopOs } from "./smb";
import { ownComputers, myRules } from "@/features/connect/machines/shared-access";
import { loadMachines, machinesKey } from "@/features/connect/machines/machines-query";
import { useNetwork, type NetworkSnapshot } from "@/features/connect/network/model";
import type { Machine } from "@/features/connect/api/types";
import { cliCommands } from "@/features/connect/lib/cli-commands";
import { isDnsLabel, meshAddress } from "@/features/connect/lib/format";
import { useConnect } from "@/features/connect/lib/query";

/** The way to the NAS through HsuLab Connect, for the person signed in. */
export type NasConnect =
  /** The NAS is not on Connect here, or its files are not shared with this person. */
  | { status: "off" }
  | { status: "loading" }
  | { status: "error"; retry: () => void }
  | {
      status: "ready";
      /** The NAS's name on Connect, as `hsulab connect smb setup` takes it. */
      name: string;
      host: string;
      address: string | null;
      missing: Missing | null;
    };
/** No computer of mine joined yet, or the one named here has nobody's leave to connect yet. */
export type Missing = { step: "computer" } | { step: "confirm"; computer: string };

const SMB_PORT = 445;

/** Pure: what Connect says about reaching this machine's files. */
export function nasOnConnect(
  machineId: string,
  machines: readonly Pick<Machine, "id" | "kind" | "mine" | "name">[],
  network: NetworkSnapshot,
): Extract<NasConnect, { status: "off" | "ready" }> {
  const share = myRules(network, machines).get(machineId);
  const rules = (share?.rules ?? []).filter(
    ({ ports }) =>
      ports === "all" ||
      ports.some((r) => r.proto === "TCP" && r.from <= SMB_PORT && r.to >= SMB_PORT),
  );
  if (!share || !rules.length || !isDnsLabel(share.node.name)) return { status: "off" };
  const [computer] = ownComputers(machines);
  const { name } = share.node;
  return {
    status: "ready",
    name,
    host: meshAddress(name),
    address: z.ipv4().safeParse(share.node.address).data ?? null,
    missing: !computer
      ? { step: "computer" }
      : rules.some((rule) => rule.from.length)
        ? null
        : { step: "confirm", computer: computer.name },
  };
}

export function useNasConnect(machineId: string | null): NasConnect {
  const enabled = machineId !== null;
  const [machines, reloadMachines] = useConnect(machinesKey("mine"), loadMachines("mine"), {
    enabled,
  });
  const [network, reloadNetwork] = useNetwork({ enabled });
  if (!machineId) return { status: "off" };
  if (machines.status === "ready" && network.status === "ready")
    return nasOnConnect(machineId, machines.value.items, network.value);
  if (machines.status === "error" || network.status === "error")
    return {
      status: "error",
      retry: () => {
        if (machines.status === "error") reloadMachines();
        if (network.status === "error") reloadNetwork();
      },
    };
  return { status: "loading" };
}

/**
 * `hsulab connect smb setup <nas> [folder]`. A name that a shell would split is quoted; one that
 * would read as an option is left out, and the command then asks which folders to connect.
 */
export function smbSetup(machine: string, share?: string, os?: DesktopOs): string {
  const command = cliCommands.setupSmb.replace("<machine>", machine);
  if (!share || share.startsWith("-")) return command;
  if (/^[\w.-]+$/.test(share)) return command + " " + share;
  if (os === "windows") {
    // PowerShell also treats typographic quotes as delimiters. Let the CLI list those folders.
    if (/[‘’‚‛]/.test(share)) return command;
    return command + " '" + share.replaceAll("'", "''") + "'";
  }
  return `${command} '${share.replaceAll("'", `'\\''`)}'`;
}
