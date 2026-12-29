import { canonicalize, type JsonObject } from "@/lib/connect-jcs";
import { uploadPolicy, type Applied } from "../api/client";
import { isConnectError } from "../api/request";
import type { MachineDetail } from "../api/types";
import { sessionMaySign, sessionSignature, usableSession, withDelegation } from "../session/signer";
import type { SessionRecord } from "../session/store";
import { requestSignature, type Envelope } from "../signing/ceremony";
import type { Names } from "../signing/describe";
import { SigningError, type PolicyChange } from "../signing/document";
import { preparedIsStale, sameReview } from "../signing/fresh-prepare";
import type { MeshGrant, MeshPolicy, PreparedMesh } from "../signing/mesh";
import { meshSigners, uploadMeshPolicy, type MeshSigners } from "../signing/mesh-sign";
import { policyPreparer, reviewLines, type Prepared } from "../signing/use-signing";
import { whoName } from "./access-model";
import { readMesh, type MeshState } from "./mesh-read";
import {
  edgeScope,
  ingressChoices,
  meshNames,
  setIngress,
  terminalAccounts,
  withinScope,
} from "./mesh-rules";

/*
 * One change to who may reach a machine, however many documents it takes. Two signed documents
 * decide it: the machine policy (who may see it, log in, which services exist) and the Mesh policy
 * (which ports open for whom). An `AccessEdit` says what both should be; here they are prepared for
 * one review, signed, then uploaded in the order Connect needs. Nothing is stored: planning again
 * after a failure finds only what is left.
 */

/** Both documents as they stand, without what already ended. */
type AccessDocs = {
  machine: MachineDetail;
  /** The machine policy the next version starts from. */
  policy: JsonObject;
  /** The Mesh rules; before the machine joined, what Connect proposes for the first version. */
  mesh: MeshGrant[];
  joined: boolean;
};

export type AccessEdit = {
  /** Changes to the machine policy, decided on the draft that is signed. */
  policy?: (docs: AccessDocs) => PolicyChange[];
  /**
   * Every Mesh rule afterwards; null leaves the Mesh policy alone. `eligible`: the accounts the web
   * terminal may take once the machine policy is in.
   */
  mesh?: (docs: AccessDocs & { eligible: readonly string[] }) => MeshGrant[] | null;
  /** The ID a new grant of this edit gets, to stop it again. */
  grantId?: string;
  /**
   * Names of people, roles and groups the machine does not know yet, by `sourceKey`; of a computer
   * by `device/<key ID>`.
   */
  names?: ReadonlyMap<string, string>;
};

/** The documents as they are reviewed; null for one that already says so. */
export type AccessPlan = {
  machine: MachineDetail;
  /** Nothing of the signed Mesh policy applies any more (`MeshState`): all of it is signed again. */
  renewed: boolean;
  signerRevoked: boolean;
  policy: {
    prepared: Prepared;
    /** Prepares the same change again: this browser's key signs only a fresh one. */
    prepare: () => Promise<Prepared>;
    session: SessionRecord | null;
    at: number;
  } | null;
  mesh: {
    policy: MeshPolicy;
    before: MeshGrant[];
    grants: MeshGrant[];
    prepared: PreparedMesh;
    ownerProposal?: MeshGrant;
  } | null;
  /** Connect can propose the Mesh policy only once this machine policy is in: planned again then. */
  later: boolean;
  signers: MeshSigners;
  names: ReadonlyMap<string, string>;
};

/** Nothing to sign: both documents already say it. */
export const nothingLeft = (plan: Pick<AccessPlan, "policy" | "mesh">) =>
  !plan.policy && !plan.mesh;

const notASigner = (machine: MachineDetail) =>
  new SigningError(
    "not_a_signer",
    machine.kind === "LAB" ? "只有簽署這台機器的管理員可以允許。" : "只有機器的擁有者可以允許。",
  );

/** An old SSH share names no account, so Connect cannot propose the machine's first Mesh policy. */
const needsAccount = (failure: unknown) =>
  isConnectError(failure) && failure.code === "mesh_review_required";

/** People whose share allows SSH without saying as which account. */
const withoutAccount = (machine: MachineDetail, now = Date.now()) =>
  machine.grants.filter(
    (grant) =>
      !grant.revokedAt &&
      (!grant.expiresAt || Date.parse(grant.expiresAt) > now) &&
      grant.permissions.includes("SSH") &&
      grant.sshAccounts.length === 0,
  );

/**
 * Prepares `edit` for the machine as it is now. `mesh` is the read the caller made already.
 * `session: false` leaves this browser's own key out (Connect refused it).
 */
export async function planAccess(
  machine: MachineDetail,
  edit: AccessEdit,
  names: (machine: MachineDetail) => Names,
  {
    session = true,
    signal,
    mesh: read,
  }: { session?: boolean; signal?: AbortSignal; mesh?: MeshState } = {},
): Promise<AccessPlan> {
  let blocked: unknown;
  const mesh =
    read ??
    (await readMesh(machine, signal).catch((failure: unknown) => {
      if (!needsAccount(failure)) throw failure;
      blocked = failure;
      return null;
    }));
  if (!mesh && !blocked) throw notASigner(machine);
  const signers = await meshSigners(signal);
  if (machine.kind === "PERSONAL" && signers.userId !== machine.ownerUserId)
    throw notASigner(machine);

  const docsWith = (policy: JsonObject): AccessDocs => ({
    machine,
    policy,
    mesh: mesh?.grants ?? [],
    joined: mesh?.joined ?? false,
  });
  const labels = new Map([...meshNames(machine), ...(edit.names ?? [])]);
  const known = names(machine);
  const words: Names = {
    ...known,
    person: (who) => {
      const name = edit.names?.get(`${who.type}/${who.id}`);
      return name ? whoName({ who, name }) : known.person(who);
    },
    device: (keyId) => edit.names?.get(`device/${keyId}`) ?? known.device?.(keyId),
  };
  const prepare =
    edit.policy && policyPreparer(machine.id, (base) => edit.policy!(docsWith(base)), words);
  const [prepared, record] = await Promise.all([
    prepare?.(),
    session && prepare ? usableSession().catch(() => null) : null,
  ]);
  const changed = prepared?.changed ? prepared : null;
  if (!mesh && !changed) {
    const who = withoutAccount(machine)[0];
    throw new SigningError(
      "mesh_review_required",
      who
        ? `先在「分享」幫${who.granteeName ?? "對方"}選好 SSH 帳號，再繼續。`
        : "有一筆 SSH 分享還沒選帳號。到「分享」選好再繼續。",
    );
  }
  const usable =
    changed &&
    record &&
    sessionMaySign(record, changed.session) &&
    (await withDelegation(changed.chains, record));

  return {
    machine,
    renewed: mesh?.renewed ?? false,
    signerRevoked: mesh?.signerRevoked ?? false,
    policy:
      changed && prepare
        ? { prepared: changed, prepare, session: usable ? record : null, at: Date.now() }
        : null,
    mesh: mesh && (await meshStep(mesh, edit, docsWith(prepared?.base ?? {}), prepared)),
    later: !mesh && Boolean(edit.mesh?.({ ...docsWith(prepared?.base ?? {}), eligible: [] })),
    signers,
    names: labels,
  };
}

async function meshStep(
  { policy, grants: before, joined, renewed }: MeshState,
  edit: AccessEdit,
  docs: AccessDocs,
  prepared: Prepared | undefined,
): Promise<AccessPlan["mesh"]> {
  // What the two entrances may have is decided by the machine policy as it will be.
  const scope = prepared
    ? edgeScope(prepared.input.document as never)
    : ingressChoices(docs.machine);
  const wanted = edit.mesh?.({ ...docs, eligible: scope.accounts });
  if (!wanted) return null;
  const known = terminalAccounts(before);
  const refused = terminalAccounts(wanted).find(
    (account) => !known.includes(account) && !scope.accounts.includes(account),
  );
  if (refused)
    throw new SigningError(
      "terminal_account",
      `「${refused}」還沒有指定給可登入的人，不能用在終端機。`,
    );
  // A share the new machine policy drops is stopped for good: its ID may not be signed again.
  const kept = new Set(ids(prepared?.input.document));
  const dropped = new Set(ids(prepared?.base).filter((id) => !kept.has(id)));
  const grants = (prepared?.changed ? withinScope(wanted, scope) : wanted).filter(
    (grant) => !dropped.has(grant.id),
  );
  if (joined && !renewed && canonicalize(grants) === canonicalize(before)) return null;
  return { policy, before, grants, prepared: await policy.prepare(grants) };
}

const ids = (document: JsonObject | undefined) =>
  ((document?.grants ?? []) as { id: string }[]).map((grant) => grant.id);

/** The rules with these accounts in the web terminal's; none removes it. */
export const withTerminal = (grants: MeshGrant[], accounts: readonly string[]) =>
  setIngress(grants, grants, "web-terminal", [...new Set(accounts)]);

/** The first version's choice about 「我的其他機器」, as the draft proposes it. */
export const ownerMachines = (grants: readonly MeshGrant[]) =>
  grants.find((grant) => grant.grantee.type === "owner-machines");

/** The same plan with 「我的其他機器」 left out of a first version, or put back as proposed. */
export async function chooseOwnerMachines<P extends Pick<AccessPlan, "mesh">>(
  plan: P,
  allow: boolean,
): Promise<P> {
  if (!plan.mesh || plan.mesh.policy.version !== 1) return plan;
  const { policy, before } = plan.mesh;
  const owner = plan.mesh.ownerProposal ?? ownerMachines(plan.mesh.grants) ?? ownerMachines(before);
  const others = plan.mesh.grants.filter((grant) => grant.grantee.type !== "owner-machines");
  const grants = allow && owner ? [owner, ...others] : others;
  return {
    ...plan,
    mesh: {
      policy,
      before,
      grants,
      ...(owner ? { ownerProposal: owner } : {}),
      prepared: await policy.prepare(grants),
    },
  };
}

/** How many Passkey prompts the plan takes: this browser's key covers only the machine policy. */
export const passkeyPrompts = (plan: Pick<AccessPlan, "policy" | "mesh" | "later">) =>
  Number(Boolean(plan.policy && !plan.policy.session)) + Number(Boolean(plan.mesh) || plan.later);

/** What was signed but not sent yet: nothing changes until every signature is there. */
export type Signed = { policy?: Envelope; applied?: Applied };

export type AccessSigningIO = {
  passkey: typeof requestSignature;
  /** This browser's signature over the machine policy, prepared again when it went stale. */
  browser: (policy: NonNullable<AccessPlan["policy"]>) => Promise<Envelope>;
  uploadPolicy: (machineId: string, envelope: Envelope) => Promise<Applied | void>;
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

async function browserSignature({
  prepared: shown,
  prepare,
  session,
  at,
}: NonNullable<AccessPlan["policy"]>): Promise<Envelope> {
  if (!session) throw new BrowserRefused();
  let prepared = shown;
  if (preparedIsStale(at, Date.now())) {
    prepared = await prepare();
    if (!sameReview(reviewLines(shown.review), reviewLines(prepared.review)))
      throw new ReviewChanged();
  }
  if (!sessionMaySign(session, prepared.session)) throw new BrowserRefused();
  const signed = await sessionSignature(session, prepared.input.payload, prepared.chains);
  if (!signed) throw new BrowserRefused();
  return {
    payload: prepared.input.payload,
    signatures: [signed.signature],
    chains: signed.chains,
  };
}

/**
 * One press. The Passkey prompt starts before anything is awaited (Safari shows it only inside the
 * click), so a press asks for one Passkey: "more" means the other document needs a press of its
 * own. The uploads come last, the machine policy first (Connect checks the Mesh rules against it);
 * a cancelled prompt therefore leaves everything as it was, and `signed` keeps the first signature
 * for the next press. "again": the first document is in, and the second is planned from it.
 */
export async function signAccess(
  plan: Pick<AccessPlan, "machine" | "policy" | "mesh" | "later" | "signers">,
  signed: Signed,
  io: AccessSigningIO,
): Promise<"more" | "again" | "done"> {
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
    signed.policy ??= await io.browser(policy);
    signed.applied = (await io.uploadPolicy(machine.id, signed.policy)) ?? undefined;
  }
  if (mesh && signature)
    await io.uploadMesh(
      machine.id,
      mesh.policy.version,
      mesh.prepared,
      signature,
      plan.signers.chains,
    );
  return plan.later ? "again" : "done";
}

export const accessSigningIO: AccessSigningIO = {
  passkey: requestSignature,
  browser: browserSignature,
  uploadPolicy,
  uploadMesh: uploadMeshPolicy,
};
