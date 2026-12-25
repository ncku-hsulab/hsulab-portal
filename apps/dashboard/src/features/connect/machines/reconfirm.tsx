import { Clock, RefreshCw } from "lucide-react";
import { useEffect } from "react";
import { toast } from "sonner";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { useNetwork, type NetworkSnapshot } from "../network/model";
import { hasReported } from "../enroll/join-words";
import { canSignMesh, SIGNER_REVOKED, useMesh, type MeshState } from "./mesh-read";
import { joinEdit } from "./share";
import { useAccessEdit } from "./use-sharing";

/*
 * The rules of a machine name it, its key and its owner. Connect takes the machine out of the
 * network as soon as one of them differs from what was signed (hsulab-connect mesh_neighbor.go), so
 * a new name needs the same rules signed again. So does a machine whose signer is revoked: a revoked
 * key must not keep the last word (PROTOCOL.md 12.35).
 */

/** What a new name does to the machine's connections: nothing, or they stop until someone signs. */
export type RenameEffect = "none" | "sign" | "wait";

export function renameEffect(
  machine: Pick<MachineDetail, "id" | "capabilities" | "kind" | "mine">,
  mesh: Pick<MeshState, "joined"> | null,
  network: Pick<NetworkSnapshot, "nodes"> | null,
): RenameEffect {
  // Only its signer reads the rules; a Mesh address says the same: they are signed.
  const joined =
    mesh?.joined || network?.nodes.some((node) => node.id === machine.id && node.address !== null);
  return !joined ? "none" : canSignMesh(machine) ? "sign" : "wait";
}

export function useRenameEffect(machine: MachineDetail): RenameEffect {
  const [mesh] = useMesh(machine);
  const [network] = useNetwork();
  return renameEffect(
    machine,
    mesh.status === "ready" ? mesh.value : null,
    network.status === "ready" ? network.value : null,
  );
}

/**
 * Renamed a moment ago: the page of the new name asks for the signature. That page may be there
 * already (the realtime event moves it too), so it is told, not only found, when it is wanted.
 */
const asked = new Map<string, string>();
const waiting = new Set<() => void>();
export function askReconfirm(machineId: string, name: string) {
  asked.set(machineId, name);
  // After the page of the old name is gone: it would take the signature with it.
  setTimeout(() => {
    for (const look of waiting) look();
  });
}

/** Signs the rules as they are for the machine as it is now. */
export function useReconfirm(machine: MachineDetail) {
  const { start, sheet } = useAccessEdit(machine);
  const confirm = () =>
    start({
      title: "重新確認連線",
      edit: () => joinEdit,
      onCancel: () => toast.warning("連線還沒恢復", { description: "到「概覽」重新確認連線。" }),
    });
  return { confirm, sheet };
}

/** On the page a rename lands on: the signature that finishes it. */
export function ReconfirmAfterRename({ machine }: { machine: MachineDetail }) {
  const { confirm, sheet } = useReconfirm(machine);
  useEffect(() => {
    const look = () => {
      if (asked.get(machine.id) !== machine.name) return;
      asked.delete(machine.id);
      confirm();
    };
    look();
    waiting.add(look);
    return () => void waiting.delete(look);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, for the machine just renamed
  }, [machine.id, machine.name]);
  return sheet;
}

/** 重新確認連線, first on 概覽 and 分享 while the machine's rules no longer apply (`renewed`). */
export function ReconfirmSection({ machine }: { machine: MachineDetail }) {
  const { confirm, sheet } = useReconfirm(machine);
  const [mesh] = useMesh(machine);
  const [network] = useNetwork();
  const signs = canSignMesh(machine);
  if (signs)
    return (
      <>
        {mesh.status === "ready" && mesh.value?.renewed && (
          <Section label="重新確認連線">
            <ActionRow
              icon={RefreshCw}
              label="重新確認連線"
              detail={
                mesh.value.signerRevoked
                  ? `${SIGNER_REVOKED}，確認後恢復連線`
                  : "確認後，其他電腦才能連到這台機器"
              }
              onClick={confirm}
            />
          </Section>
        )}
        {sheet}
      </>
    );
  // Without the rules, only that nothing connects is known, and who can change it.
  const closed =
    network.status === "ready" &&
    network.value.nodes.some((node) => node.id === machine.id && node.address === null);
  return closed && hasReported(machine) && machine.capabilities.includes("reduce") ? (
    <Section label="重新確認連線">
      <ValueRow
        icon={Clock}
        label="還不能連線"
        detail={`等${machine.kind === "LAB" ? "管理員" : "擁有者"}確認`}
      />
    </Section>
  ) : null;
}
