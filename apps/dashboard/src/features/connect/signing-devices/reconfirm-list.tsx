import { Server } from "lucide-react";
import { NavigationRow, Section } from "@ncku-hsulab/ui/list";
import type { SignedConnection } from "../api/types";
import { connectPath } from "../views";

/*
 * Only the newest rules of a machine count, and only while the key that signed them is not revoked
 * (hsulab-connect PROTOCOL.md 12.35). So whoever revokes a signer hears first which machines stop.
 */

/** The machines whose connections stop with the signer being removed. */
export function ReconfirmList({ connections }: { connections: readonly SignedConnection[] }) {
  if (connections.length === 0) return null;
  return (
    <Section
      caption="需要重新確認的機器"
      footer="它們的連線會停止，重新確認後恢復。"
      className="mb-0 text-left"
    >
      {connections.map(({ machineId, name }) => (
        <NavigationRow
          key={machineId}
          icon={Server}
          title={name}
          href={connectPath({ name: "machine", machine: name, page: "overview" })}
        />
      ))}
    </Section>
  );
}

/** What is left to do once the signer is gone; undefined when nothing is. */
export function reconfirmWords(connections: readonly SignedConnection[]): string | undefined {
  const [first] = connections;
  if (!first) return undefined;
  return connections.length === 1
    ? `到 ${first.name} 重新確認連線。`
    : `${first.name} 等 ${connections.length} 台機器需要重新確認連線。`;
}
