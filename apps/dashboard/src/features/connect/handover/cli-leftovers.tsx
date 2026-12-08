import { useState } from "react";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { errorMessage } from "@/lib/errors";
import {
  cliScopeLabel,
  cliSessionName,
  keepCliConnectOnly,
  listCliSessions,
  revokeCliSession,
} from "@/features/cli/cli-sessions";
import { useResource } from "@/hooks/use-resource";
import type { MachineDetail } from "../api/types";

/**
 * After a handover the previous owner's HsuLab CLI sign-ins on this machine are still theirs
 * (PROTOCOL.md 12.1b leaves them alone). This offers the three choices, per sign-in, and nothing
 * happens without one of them. Shown only where the machine is no longer the viewer's own.
 */
export function CliLeftovers({ machine, viewerId }: { machine: MachineDetail; viewerId: string }) {
  const [sessions, reload] = useResource(listCliSessions, ["cli", "sessions"], false, true);
  const [error, setError] = useState("");
  const [kept, setKept] = useState(false);
  const handedAway = !machine.mine && machine.authority?.userId !== viewerId;
  if (!handedAway || kept || sessions.status !== "ready") return null;
  const mine = sessions.value.filter((session) => session.machineId === machine.id);
  if (mine.length === 0) return null;

  async function act(action: () => Promise<void>, fallback: string) {
    setError("");
    try {
      await action();
      reload();
    } catch (failure) {
      setError(errorMessage(failure, fallback));
    }
  }

  return (
    <>
      <Section
        caption="這台機器上的 HsuLab 登入"
        footer="這台機器已移交，以下登入仍可用你的身分操作它。"
      >
        {mine.map((session) => (
          <SessionRows
            key={session.id}
            name={cliSessionName(session)}
            scope={cliScopeLabel[session.scope]}
            canNarrow={session.scope === "full"}
            onLogout={() =>
              act(() => revokeCliSession(session.id), "暫時無法登出，這個登入沒有任何變更。")
            }
            onConnectOnly={() =>
              act(() => keepCliConnectOnly(session.id), "暫時無法調整權限，這個登入沒有任何變更。")
            }
          />
        ))}
        <ActionRow label="保留" onClick={() => setKept(true)} />
      </Section>
      {error && <Notice tone="error">{error}</Notice>}
    </>
  );
}

function SessionRows({
  name,
  scope,
  canNarrow,
  onLogout,
  onConnectOnly,
}: {
  name: string;
  scope: string;
  canNarrow: boolean;
  onLogout: () => void;
  onConnectOnly: () => void;
}) {
  return (
    <>
      <ValueRow label={name} value={scope} />
      {canNarrow && <ActionRow label={`${name}：只保留 Connect`} onClick={onConnectOnly} />}
      <ActionRow label={`${name}：登出`} destructive onClick={onLogout} />
    </>
  );
}
