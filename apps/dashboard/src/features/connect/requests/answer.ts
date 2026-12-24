import type { AccessRequest, Machine, MachineDetail } from "../api/types";
import { isLiveGrant } from "../lib/format";
import { boundPorts, type AccessRow } from "../machines/access-model";
import { heldBy } from "../machines/share";
import type { MeshRules } from "../machines/mesh-read";
import { effectivePolicy } from "../machines/reductions";
import { ownComputers, portShares } from "../machines/shared-access";
import { terminalAllowed } from "../machines/terminal-access";
import type { NetworkSnapshot } from "../network/model";

/*
 * What an answered request really gives. Connect calls a request approved once the machine policy
 * has its grant; its ports open only when the Mesh policy has them too, and only for a computer
 * that joined Connect. SSH is answered with the person's share (PROTOCOL.md 12.32): hsulabd takes a
 * shared login only through the web terminal, whose key is not the requesting computer's, so a
 * grant bound to that computer opens none. Everything here is derived; nothing is remembered. Pure,
 * for tests.
 */

type Asked = Pick<AccessRequest, "permissions" | "sshAccounts" | "durationSec" | "createdAt">;

/** SSH is answered with a share, whatever else the request asks for. */
export const needsShare = (request: Pick<AccessRequest, "permissions">) =>
  request.permissions.includes("SSH");

/** Whether an end is at least as late as the one asked for, counted from when it was asked. */
const lastsAs = (request: Asked, end: string | null) =>
  end === null ||
  (request.durationSec !== null &&
    Date.parse(end) >= Date.parse(request.createdAt) + request.durationSec * 1000);

const accountsIn = (request: Asked, accounts: readonly string[]) =>
  request.sshAccounts.length
    ? request.sshAccounts.some((account) => accounts.includes(account))
    : accounts.length > 0;

/** The person's share works, and lets them log in. */
const opensLogin = (row: AccessRow | undefined): row is AccessRow =>
  row !== undefined && row.accounts.length > 0 && row.missing.every((item) => item === "bound");

/** Still to answer: the person's share already gives what they ask for. */
export function coveredByShare(request: Asked, row: AccessRow | undefined): boolean {
  return (
    opensLogin(row) &&
    // A Mesh rule alone is no login: the machine policy names the accounts.
    accountsIn(request, heldBy(row).accounts) &&
    (!request.permissions.includes("FORWARD") || row.every) &&
    lastsAs(request, row.ends[0] ?? null)
  );
}

/**
 * An approved request, for who approves: `rest` its ports are still to sign, `share` the login
 * is still to open, `empty` the machine has no service to open. `unknown` claims nothing: this person does
 * not read the machine's rules, or Connect does not list the grant (yet, or any more).
 */
export function approvedState(
  request: Asked & Pick<AccessRequest, "grantId" | "grantEndsAt">,
  machine: MachineDetail,
  mesh: MeshRules | null,
  row: AccessRow | undefined,
  now = Date.now(),
): "done" | "rest" | "share" | "empty" | "ended" | "unknown" {
  if (request.grantEndsAt && Date.parse(request.grantEndsAt) <= now) return "ended";
  const live = machine.grants.filter((grant) => isLiveGrant(grant, now));
  const grant = machine.grants.find((item) => item.id === request.grantId);
  if (grant && !live.includes(grant)) return "ended";
  if (!mesh || !grant) return "unknown";
  // The signer may have given less than was asked: what counts is that it works.
  if (needsShare(request)) return opensLogin(row) ? "done" : "share";
  const rules = mesh.joined ? mesh.grants : [];
  const ports = boundPorts(grant, {
    grants: live,
    services: effectivePolicy(machine).services,
    mesh: rules,
  });
  if (!ports.length) return request.permissions.includes("FORWARD") ? "empty" : "done";
  return rules.some((rule) => rule.id === grant.id) && !mesh.renewed ? "done" : "rest";
}

/**
 * What the requester can do now: `open` it works, `computer` none of their computers can connect
 * yet, `waiting` the ports are not open yet, `share` SSH is not theirs yet. `unknown` claims nothing.
 */
export type Usable = "open" | "computer" | "waiting" | "share" | "unknown";
export function usable(
  request: Asked & Pick<AccessRequest, "machineId" | "requesterUserId" | "status">,
  {
    machine,
    machines,
    network,
    computer,
  }: {
    machine: MachineDetail | null;
    machines: readonly Machine[] | null;
    network: NetworkSnapshot | null;
    /** Their machine whose key the request names; null when none has it, undefined while unread. */
    computer: string | null | undefined;
  },
  now = Date.now(),
): Usable {
  if (needsShare(request)) {
    if (!machine) return "unknown";
    // A grant bound to one computer gives no login.
    const login = machine.grants.some(
      (grant) =>
        isLiveGrant(grant, now) &&
        !grant.deviceKeyId &&
        grant.grantee.type === "user" &&
        grant.grantee.id === request.requesterUserId &&
        grant.permissions.includes("SSH") &&
        accountsIn(request, grant.sshAccounts) &&
        // Still to answer: a share that ends sooner is the one being extended.
        (request.status !== "PENDING" || lastsAs(request, grant.expiresAt)),
    );
    if (!login) return "share";
    if (!network) return "unknown";
    if (terminalAllowed(machine, null, network) === false) return "waiting";
  }
  if (!request.permissions.includes("FORWARD")) return "open";
  if (!machines || !network) return "unknown";
  // A share is for all their computers, an approval for the one that asked.
  const bound = !needsShare(request);
  if (bound && computer === undefined) return "unknown";
  const from = new Set(bound ? [computer] : ownComputers(machines).map((item) => item.id));
  if (!network.nodes.some((node) => from.has(node.id) && node.address)) return "computer";
  const selectors = bound
    ? network.selectors.filter((item) => item.members.some((id) => from.has(id)))
    : network.selectors;
  const share = portShares({ ...network, selectors }, machines).get(request.machineId);
  return share?.rules.some((rule) => rule.ports === "all" || rule.ports.length > 0)
    ? "open"
    : "waiting";
}
