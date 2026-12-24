import { Network } from "lucide-react";
import { ActionRow, ValueRow } from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { portsOf } from "./access-model";
import { joinEdit } from "./share";
import { useAccessEdit, useAccessRows, useSharing } from "./use-sharing";

/**
 * 決定誰可以連線: what a machine needs once it has joined and nobody can reach it yet. What there is
 * to review is signed as it is proposed (我的其他機器 can be left out). A lab machine starts with
 * nobody, and signing that would open nothing: the administrator picks someone in the share form.
 */
export function useFirstAccess(machine: MachineDetail) {
  const shares = useAccessRows(machine);
  const sharing = useSharing(machine, shares);
  const access = useAccessEdit(machine);
  const empty = machine.kind === "LAB" && !shares.mesh?.grants.length;
  return {
    /** The machine's rules are signed; null while that is not known. */
    decided: shares.mesh && shares.mesh.joined && !shares.mesh.renewed,
    /** Signed for the machine's old data: 重新確認連線 asks for it, not this. */
    renewed: Boolean(shares.mesh?.renewed),
    /** Someone may connect. */
    open: Boolean(shares.mesh && portsOf(shares.mesh.grants).length),
    start: () =>
      empty ? sharing.open() : access.start({ title: "誰可以連線", edit: () => joinEdit }),
    element: (
      <>
        {sharing.element}
        {access.sheet}
      </>
    ),
  };
}

/** The same on 概覽, for who left before deciding. */
export function FirstAccessRow({ machine }: { machine: MachineDetail }) {
  const first = useFirstAccess(machine);
  if (first.renewed) return <ValueRow label="還不能連線" detail="等你重新確認" />;
  return (
    <>
      <ActionRow
        icon={Network}
        label="決定誰可以連線"
        detail="還沒有人能連到這台機器"
        onClick={first.start}
      />
      {first.element}
    </>
  );
}
