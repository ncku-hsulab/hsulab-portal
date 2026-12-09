import { useState } from "react";
import { toast } from "sonner";
import { errorMessage } from "@/lib/errors";
import { reduceAccess } from "../api/client";
import type { MachineDetail, Reduction, ReductionKind } from "../api/types";
import { useConnectRefresh } from "../lib/query";

/**
 * Unsigned reductions (U1–U4 follow-ups): turning SSH, Portal certificates, admins or shared
 * server off, removing a service or a route, or an account mapping. Taking access away needs no
 * signature: Connect applies it at once (AccessView) and the daemon keeps it as an overlay on its
 * signed policy until a version signed after it.
 */

/** Reductions made in this tab, until a later signed version (which folds them in) arrives. */
const made = new Map<string, { reduction: Reduction; atVersion: number }[]>();

export function activeReductions(machine: MachineDetail): Reduction[] {
  const local = (made.get(machine.id) ?? []).filter(
    (entry) => machine.policyVersion <= entry.atVersion,
  );
  made.set(machine.id, local);
  const server = machine.reductions ?? [];
  const known = new Set(server.map((reduction) => reduction.id));
  return [...server, ...local.map((entry) => entry.reduction).filter((r) => !known.has(r.id))];
}

/** The signed settings with the active reductions folded in, the way the daemon applies them. */
export function effectivePolicy(machine: MachineDetail) {
  const reductions = activeReductions(machine);
  const has = (kind: ReductionKind) => reductions.some((reduction) => reduction.kind === kind);
  const targets = (kind: ReductionKind) =>
    new Set(reductions.filter((r) => r.kind === kind).map((r) => r.target));
  const policy = machine.policy;
  const removedServices = targets("remove_service");
  const unpublished = targets("unpublish_route");
  const removedAccounts = targets("remove_grantee_account");
  return {
    reductions,
    sshEnabled: Boolean(policy?.ssh.enabled) && !has("disable_ssh"),
    portalCert: Boolean(policy?.ssh.portalCert) && !has("disable_portal_cert"),
    adminsTunnel: Boolean(policy?.adminsAllowed.tunnel) && !has("disable_admins"),
    /** The administrators' accounts with disable_admins folded in (it ends their SSH too). */
    adminsAccounts: has("disable_admins") ? [] : (policy?.adminsAllowed.sshAccounts ?? []),
    sharedServer: Boolean(policy?.ssh.sharedServer.enabled) && !has("disable_shared_server"),
    services: machine.services
      .filter((service) => !removedServices.has(service.name))
      .map((service) =>
        unpublished.has(service.name) ? { ...service, publicRoute: false } : service,
      ),
    accountMap: (policy?.ssh.accountMap ?? [])
      .map((entry) => ({
        ...entry,
        accounts: entry.accounts.filter(
          (account) => !removedAccounts.has(`${entry.grantee.id}:${account}`),
        ),
      }))
      .filter((entry) => entry.accounts.length > 0),
    /** True while a reduction is active: the next signature folds it in. */
    pending: reductions.length > 0,
  };
}

export type Effective = ReturnType<typeof effectivePolicy>;

/** One active reduction in words, for the overview's 「已生效、尚未簽入」 line. */
export function reductionLabel(reduction: Pick<Reduction, "kind" | "target">): string {
  switch (reduction.kind) {
    case "disable_ssh":
      return "關閉 SSH";
    case "disable_portal_cert":
      return "關閉 HsuLab 帳號登入";
    case "remove_service":
      return `移除服務 ${reduction.target}`;
    case "unpublish_route":
      return `停止 ${reduction.target} 的自架服務`;
    case "disable_admins":
      return "停止所有管理員存取";
    case "disable_shared_server":
      return "關閉自動建立帳號";
    case "remove_grantee_account":
      return `移除本機帳號 ${reduction.target.split(":").pop() ?? ""} 的登入`;
  }
}

/** `remove_grantee_account` target: `<grantee UUID>:<account>` (T-B1 follow-ups). */
export const granteeAccount = (granteeId: string, account: string) => `${granteeId}:${account}`;

export function useReductions(machine: MachineDetail) {
  const refresh = useConnectRefresh();
  const [busy, setBusy] = useState<string | null>(null);
  async function reduce(kind: ReductionKind, label: string, target = "") {
    const key = `${kind}:${target}`;
    setBusy(key);
    try {
      const reduction = await reduceAccess(machine.id, kind, target);
      made.set(machine.id, [
        ...(made.get(machine.id) ?? []),
        { reduction, atVersion: machine.policyVersion },
      ]);
      // A reduction has no acknowledgement from the machine: it is 「已送出」, never 「已生效」 (Q4, PROTOCOL.md 12.28).
      toast.success(`已送出 · ${label}`, {
        description: machine.online ? undefined : `${machine.name} 離線，上線時會先套用這項。`,
      });
      void refresh();
      return true;
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法變更，沒有任何變更。"));
      return false;
    } finally {
      setBusy(null);
    }
  }
  return { reduce, busy: (kind: ReductionKind, target = "") => busy === `${kind}:${target}` };
}
