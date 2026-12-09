import { canonicalize, isObject, type Json, type JsonObject } from "@/lib/connect-jcs";

/*
 * High-risk changes (PROTOCOL.md 12.3.3), the same rule as hsulab-connect-protocol's
 * policy.HighRisk: a new version that grants SSH or administration. A browser's session key signs
 * one only within 10 minutes of its sign-in; after that one Passkey (or another device) signs.
 */

const list = (value: Json | undefined): Json[] => (Array.isArray(value) ? value : []);
const obj = (value: Json | undefined): JsonObject => (isObject(value) ? value : {});
const strings = (value: Json | undefined) =>
  list(value).filter((item): item is string => typeof item === "string");
const gains = (before: string[], after: string[]) => after.some((item) => !before.includes(item));
const turnsOn = (before: Json | undefined, after: Json | undefined) =>
  after === true && before !== true;

/** Pure, for tests. `prev` null compares against an empty policy. */
export function isHighRisk(prev: JsonObject | null, next: JsonObject): boolean {
  const before = prev ?? {};
  const [sshBefore, sshAfter] = [obj(before.ssh), obj(next.ssh)];
  const [shareBefore, shareAfter] = [obj(sshBefore.sharedServer), obj(sshAfter.sharedServer)];
  const [adminsBefore, adminsAfter] = [obj(before.adminsAllowed), obj(next.adminsAllowed)];
  if (
    turnsOn(sshBefore.enabled, sshAfter.enabled) ||
    turnsOn(shareBefore.enabled, shareAfter.enabled) ||
    turnsOn(sshBefore.portalCert, sshAfter.portalCert) ||
    turnsOn(adminsBefore.tunnel, adminsAfter.tunnel) ||
    gains(strings(adminsBefore.sshAccounts), strings(adminsAfter.sshAccounts)) ||
    gains(strings(shareBefore.groups), strings(shareAfter.groups))
  )
    return true;
  const signersBefore = list(before.signers).map(canonicalize);
  if (list(next.signers).some((signer) => !signersBefore.includes(canonicalize(signer))))
    return true;
  const maps = new Map(
    list(sshBefore.accountMap).map((entry) => [
      canonicalize(obj(entry).grantee ?? null),
      strings(obj(entry).accounts),
    ]),
  );
  if (
    list(sshAfter.accountMap).some((entry) =>
      gains(maps.get(canonicalize(obj(entry).grantee ?? null)) ?? [], strings(obj(entry).accounts)),
    )
  )
    return true;
  const grants = new Map(list(before.grants).map((grant) => [obj(grant).id, obj(grant)]));
  return list(next.grants).some((item) => {
    const grant = obj(item);
    const old = grants.get(grant.id);
    const hadSSH = old !== undefined && strings(old.permissions).includes("SSH");
    return (
      (strings(grant.permissions).includes("SSH") && !hadSSH) ||
      gains(strings(old?.sshAccounts), strings(grant.sshAccounts))
    );
  });
}
