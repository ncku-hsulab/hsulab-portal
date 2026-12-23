import { TERMINAL_NOT_ALLOWED, terminalBlockedReason } from "@/features/terminal/launch";
import type { MachineDetail } from "../api/types";
import { useNetwork, type NetworkSnapshot } from "../network/model";
import { canSignMesh, useMesh, type MeshState } from "./mesh-read";
import { terminalAccounts } from "./mesh-rules";
import { effectivePolicy } from "./reductions";

/**
 * Whether the machine lets the web terminal in as one of the viewer's accounts. A signer reads it
 * from the Mesh policy. Everyone else only learns from the network that the machine lets the web
 * terminal in at all, not as which accounts: then it is "unknown", never "no".
 */
export function terminalAllowed(
  machine: Pick<MachineDetail, "id" | "sshLogin">,
  mesh: Pick<MeshState, "grants" | "joined" | "renewed"> | null,
  network: NetworkSnapshot | null,
): boolean | "unknown" {
  if (mesh) {
    const allowed = mesh.joined && !mesh.renewed ? terminalAccounts(mesh.grants) : [];
    return (machine.sshLogin?.accounts ?? []).some((account) => allowed.includes(account));
  }
  if (!network?.nodes.some((node) => node.id === machine.id)) return "unknown";
  const entrance = new Set(
    network.selectors.filter((item) => item.type === "web-terminal").map((item) => item.id),
  );
  return network.grants.some((grant) => grant.to === machine.id && entrance.has(grant.selector))
    ? "unknown"
    : false;
}

/** Why the viewer cannot open the terminal, for the machine's header and SSH 與終端機 alike. */
export function useTerminalBlock(machine: MachineDetail) {
  const signs = canSignMesh(machine);
  const accounts = machine.sshLogin?.accounts.length ?? 0;
  const { sshEnabled } = effectivePolicy(machine);
  // Asked only where the answer can matter.
  const asks = sshEnabled && accounts > 0;
  const [mesh] = useMesh(machine, asks);
  const [network] = useNetwork({ enabled: asks && !signs });
  const reason = terminalBlockedReason({
    online: machine.online,
    sshEnabled,
    accounts,
    terminalAllowed: signs
      ? mesh.status === "ready" && mesh.value
        ? terminalAllowed(machine, mesh.value, null)
        : "unknown"
      : terminalAllowed(machine, null, network.status === "ready" ? network.value : null),
  });
  return { reason, notAllowed: reason === TERMINAL_NOT_ALLOWED };
}
