import { isObject, type JsonObject } from "@/lib/connect-jcs";
import { getMachine, uploadPolicy } from "../api/client";
import type { MachineDetail } from "../api/types";
import { isDnsLabel } from "../lib/format";
import { sessionMaySign, sessionSignature, usableSession, withDelegation } from "../session/signer";
import type { SessionRecord } from "../session/store";
import { requestSignature, type Envelope } from "../signing/ceremony";
import type { Names } from "../signing/describe";
import { SigningError, type PolicyChange } from "../signing/document";
import { preparedIsStale, sameReview } from "../signing/fresh-prepare";
import type { MeshGrant, MeshPolicy, PreparedMesh } from "../signing/mesh";
import { meshSigners, uploadMeshPolicy, type MeshSigners } from "../signing/mesh-sign";
import { policyPreparer, reviewLines, type Prepared } from "../signing/use-signing";
import { setIngress } from "./mesh-rules";
import {
  assertSamePort,
  gatewayPorts,
  isUrlPort,
  readMesh,
  urlMissing,
  urlServices,
  type UrlStep,
  type UrlTarget,
} from "./url-access";

/*
 * Finishing 「允許使用對外網址」 (url-access.ts says what is missing): both documents prepared for
 * one review, signed, then uploaded in the order Connect needs.
 */

/** The two documents as they are reviewed; null for one that already allows the port. */
export type UrlPlan = {
  target: UrlTarget;
  machine: MachineDetail;
  service: string;
  port: number;
  missing: UrlStep[];
  /** The Mesh policy was signed for an earlier identity of the machine: all of it is signed again. */
  renewed: boolean;
  policy: {
    prepared: Prepared;
    session: SessionRecord | null;
    /** When it was prepared (epoch ms): this browser's key signs only a fresh one. */
    at: number;
  } | null;
  mesh: { policy: MeshPolicy; grants: MeshGrant[]; prepared: PreparedMesh } | null;
  signers: MeshSigners;
};

/** The one change to the machine policy, decided on the draft that is signed. */
function openService(draft: JsonObject, name: string, port: number): PolicyChange {
  const service = (Array.isArray(draft.services) ? draft.services : [])
    .filter(isObject)
    .find((item) => item.name === name);
  if (!service)
    return {
      kind: "add-service",
      service: { name, protocol: "HTTP", port, publicRoute: true },
    };
  if (service.port !== port || service.protocol !== "HTTP")
    throw new SigningError("service_changed", "這個服務剛被改過，請重新選一次。");
  return { kind: "set-public-route", name, value: true };
}

/** The Mesh rules with this port added to the gateway's; every other rule and port stays. */
export const withGatewayPort = (grants: MeshGrant[], port: number) =>
  setIngress(grants, grants, "gateway", [
    ...new Set([...gatewayPorts(grants), port].map((value) => String(value))),
  ]);

/** The first version's choice about 「我的其他機器」, as the draft proposes it. */
export const ownerMachines = (grants: readonly MeshGrant[]) =>
  grants.find((grant) => grant.grantee.type === "owner-machines");

/**
 * Reads everything again and prepares what is missing for review, so it also resumes a step that
 * was left halfway. `session: false` leaves this browser's own key out (Connect refused it).
 */
export async function planUrlAccess(
  target: UrlTarget,
  names: (machine: MachineDetail) => Names,
  { session = true, signal }: { session?: boolean; signal?: AbortSignal } = {},
): Promise<UrlPlan> {
  const machine = await getMachine(target.machineId, signal);
  assertSamePort(machine, target);
  const mesh = await readMesh(machine, signal);
  if (!mesh)
    throw new SigningError(
      "not_a_signer",
      machine.kind === "LAB" ? "只有簽署這台機器的管理員可以允許。" : "只有機器的擁有者可以允許。",
    );
  const missing = urlMissing(machine, target, mesh.gateway);
  const port = urlServices(machine).find((item) => item.name === target.service)?.port;
  const chosen = port ?? target.port;
  if (chosen === undefined || !isUrlPort(chosen) || !isDnsLabel(target.service))
    throw new SigningError("service_missing", "找不到這個服務，請重新選一次。");
  const base = {
    target,
    machine,
    service: target.service,
    port: chosen,
    missing,
    renewed: mesh.renewed,
  };
  const signers = await meshSigners(signal);
  if (machine.kind === "PERSONAL" && signers.userId !== machine.ownerUserId)
    throw new SigningError("not_a_signer", "只有機器的擁有者可以允許。");
  const [policy, meshStep] = await Promise.all([
    missing.includes("service") || missing.includes("publicRoute")
      ? preparePolicy(machine, target.service, chosen, names(machine), session)
      : null,
    missing.includes("gateway") ? prepareMesh(mesh.policy, chosen) : null,
  ]);
  return { ...base, signers, policy, mesh: meshStep };
}

const policyOf = (machine: MachineDetail, service: string, port: number, names: Names) =>
  policyPreparer(machine.id, (draft) => openService(draft, service, port), names);

async function preparePolicy(
  machine: MachineDetail,
  service: string,
  port: number,
  names: Names,
  session: boolean,
) {
  const [prepared, record] = await Promise.all([
    policyOf(machine, service, port, names)(),
    session ? usableSession().catch(() => null) : null,
  ]);
  const usable =
    record &&
    sessionMaySign(record, prepared.session) &&
    (await withDelegation(prepared.chains, record));
  return { prepared, session: usable ? record : null, at: Date.now() };
}

async function prepareMesh(policy: MeshPolicy, port: number) {
  const grants = withGatewayPort(policy.grants, port);
  return { policy, grants, prepared: await policy.prepare(grants) };
}

/** The same plan with 「我的其他機器」 left out of a first version, or put back as proposed. */
export async function chooseOwnerMachines(plan: UrlPlan, allow: boolean): Promise<UrlPlan> {
  if (!plan.mesh || plan.mesh.policy.version !== 1) return plan;
  const { policy } = plan.mesh;
  const owner = ownerMachines(policy.grants);
  const others = plan.mesh.grants.filter((grant) => grant.grantee.type !== "owner-machines");
  const grants = allow && owner ? [owner, ...others] : others;
  return { ...plan, mesh: { policy, grants, prepared: await policy.prepare(grants) } };
}

/** How many Passkey prompts the plan takes: this browser's key covers only the machine policy. */
export const passkeyPrompts = (plan: Pick<UrlPlan, "policy" | "mesh">) =>
  Number(Boolean(plan.policy && !plan.policy.session)) + Number(Boolean(plan.mesh));

/** What was signed but not sent yet: nothing changes until every signature is there. */
export type Signed = { policy?: Envelope };

export type UrlSigningIO = {
  passkey: typeof requestSignature;
  /** This browser's signature over the machine policy, prepared again when it went stale. */
  browser: (plan: UrlPlan) => Promise<Envelope>;
  uploadPolicy: (machineId: string, envelope: Envelope) => Promise<unknown>;
  uploadMesh: typeof uploadMeshPolicy;
};

/** The review changed since it was shown: the person looks at the new one first. */
export class ReviewChanged extends SigningError {
  constructor() {
    super("review_changed", "設定剛被更新，請再確認一次。");
  }
}
/** This browser's key does not sign for this machine after all: a Passkey does. */
export class BrowserRefused extends SigningError {
  constructor() {
    super("browser_refused", "這個瀏覽器不能簽署這項變更，請改用 Passkey。");
  }
}

export function browserSigner(names: (machine: MachineDetail) => Names) {
  return async ({ policy, machine, service, port }: UrlPlan): Promise<Envelope> => {
    if (!policy?.session) throw new BrowserRefused();
    let { prepared } = policy;
    if (preparedIsStale(policy.at, Date.now())) {
      const fresh = await policyOf(machine, service, port, names(machine))();
      if (!sameReview(reviewLines(prepared.review), reviewLines(fresh.review)))
        throw new ReviewChanged();
      prepared = fresh;
    }
    if (!sessionMaySign(policy.session, prepared.session)) throw new BrowserRefused();
    const signed = await sessionSignature(policy.session, prepared.input.payload, prepared.chains);
    if (!signed) throw new BrowserRefused();
    return {
      payload: prepared.input.payload,
      signatures: [signed.signature],
      chains: signed.chains,
    };
  };
}

/**
 * One press. The Passkey prompt starts before anything is awaited (Safari shows it only inside the
 * click), so a press asks for one Passkey: "more" means the other document needs a press of its
 * own. The uploads come last, the machine policy first; a cancelled prompt therefore leaves
 * everything as it was, and `signed` keeps the first signature for the next press.
 */
export async function signUrlAccess(
  plan: UrlPlan,
  signed: Signed,
  io: UrlSigningIO,
): Promise<"more" | "done"> {
  const { policy, mesh, machine } = plan;
  if (policy && !policy.session && !signed.policy) {
    const { input, chain, chains } = policy.prepared;
    const signature = await io.passkey(input.challengeBytes, chain);
    signed.policy = {
      payload: input.payload,
      signatures: [signature],
      ...(chains?.length ? { chains } : {}),
    };
    if (mesh) return "more";
  }
  const signature = mesh
    ? await io.passkey(mesh.prepared.challengeBytes, plan.signers.passkeys)
    : null;
  if (policy) {
    signed.policy ??= await io.browser(plan);
    await io.uploadPolicy(machine.id, signed.policy);
  }
  if (mesh && signature)
    await io.uploadMesh(
      machine.id,
      mesh.policy.version,
      mesh.prepared,
      signature,
      plan.signers.chains,
    );
  return "done";
}

export const urlSigningIO = (names: (machine: MachineDetail) => Names): UrlSigningIO => ({
  passkey: requestSignature,
  browser: browserSigner(names),
  uploadPolicy,
  uploadMesh: uploadMeshPolicy,
});
