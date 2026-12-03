import { getMachine } from "../api/client";
import type { SessionUse } from "./signer";

/**
 * A machine verifies browser signatures (`p256`, PROTOCOL.md 12.3) from this hsulabd version on;
 * an older daemon refuses them. Until every machine a document is for runs it, a Passkey signs.
 */
export const MIN_SESSION_DAEMON = "0.1.10";

const parts = (version: string) =>
  version
    .replace(/^v/, "")
    .split(/[-+]/)[0]!
    .split(".")
    .map((part) => Number.parseInt(part, 10));

/** Whether a daemon version accepts browser signatures. Unknown or malformed: no. Pure, for tests. */
export function daemonAcceptsSession(version: string | null | undefined, min = MIN_SESSION_DAEMON) {
  if (!version) return false;
  const have = parts(version);
  const want = parts(min);
  if (have.length < 3 || have.some((part) => Number.isNaN(part))) return false;
  for (let index = 0; index < 3; index++) {
    if (have[index]! !== want[index]!) return have[index]! > want[index]!;
  }
  // A pre-release of the minimum version (0.1.10-rc.1) is older than it.
  return !/-/.test(version.replace(/\+.*$/, ""));
}

/**
 * `use` when every machine the document is for runs an hsulabd that verifies browser signatures;
 * otherwise undefined, and a Passkey signs. A machine that cannot be read counts as too old.
 */
export async function sessionFor(machineIds: string[], use: SessionUse) {
  if (machineIds.length === 0) return undefined;
  try {
    const machines = await Promise.all(machineIds.map((id) => getMachine(id)));
    return machines.every((machine) => daemonAcceptsSession(machine.daemonVersion))
      ? use
      : undefined;
  } catch {
    return undefined;
  }
}
