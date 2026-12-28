import type { NetworkSnapshot } from "../network/model";
import { isAccountName, isDnsLabel, meshAddress } from "./format";

/**
 * Commands the Connect pages show to copy. Each one is listed in test/fixtures/cli-commands.txt,
 * which hsulab-cli checks against its real flags (TestPortalCommandsParse), so a page never shows a
 * flag the CLI does not have. Placeholders in angle brackets stand for one argument.
 */
export const cliCommands = {
  /** Signs this computer in; the browser goes on to authorize it (its key can then ask for access). */
  signIn: "hsulab auth login",
  setupSsh: "hsulab connect ssh setup <machine>",
  setupSmb: "hsulab connect smb setup <machine>",
  dial: "hsulab connect dial <machine>.hsulab.internal 5432",
  /** Shows a code to type here; without --code the command is guided and may ask to sign in. */
  addHere: "hsulab connect machine add --code",
  addPersonal: "hsulab connect machine add --personal",
  addOutbound: "hsulab connect machine add --personal --no-ssh",
  addOverSsh: "hsulab connect machine add --ssh user@host --name gpu1",
  joinToken: "hsulab connect machine join-token --count 10 --expires 1h",
  joinWithToken: "hsulab connect machine add --kind LAB --join-secret <token>",
} as const;

/** What the copy button copies: the command up to its first placeholder, ready for the value. */
export const copyable = (command: string) => command.replace(/<[^>]+>.*$/, "");

/** The owner wildcard and the certificate login list are independent. */
export function ownerNetworkGrant(network: NetworkSnapshot, machineId: string) {
  const node = network.nodes.find((item) => item.id === machineId);
  if (node?.kind !== "PERSONAL" || !node.address || !node.online) return;
  const sources = new Set(
    network.selectors
      .filter(
        (source) =>
          source.type === "owner-machines" && source.members.some((id) => id !== machineId),
      )
      .map((source) => source.id),
  );
  return network.grants.find((grant) => grant.to === machineId && sources.has(grant.selector));
}

/** Personal setup already installs the managed SSH block. */
export function sshExample(machine: string, account: string | undefined) {
  if (!account || !isAccountName(account) || !isDnsLabel(machine)) return;
  return [`ssh ${account}@${meshAddress(machine)}`];
}
