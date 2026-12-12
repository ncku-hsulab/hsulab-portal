import { canonicalBytes, type JsonObject } from "@/lib/connect-jcs";
import { getDeviceChain } from "../api/client";
import { fromBase64Url, toBase64Url } from "./bytes";
import { chainPasskeys, ownerChainProof, requestSignature } from "./ceremony";
import { challengeOf, signingInput, SigningError } from "./document";

export type MeshGroupDraft = {
  groupId: string;
  name: string;
  members: readonly string[];
  version: number;
  prevHash?: string;
};

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const salt = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const digest = (doc: JsonObject) => challengeOf(canonicalBytes(doc));

// UUIDs are ASCII, so ordinary string ordering matches Go's byte ordering.
// The final unpaired node moves up unchanged, never duplicated.
async function membersRoot(salts: Record<string, string>) {
  const keys = Object.keys(salts).sort();
  if (!keys.length) return digest({ type: "hsulab.mesh-group-empty/1" });
  let level = await Promise.all(
    keys.map((machineId) =>
      digest({ type: "hsulab.mesh-group-member/1", machineId, salt: salts[machineId] }),
    ),
  );
  while (level.length > 1) {
    const next: (Promise<string> | string)[] = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i],
        right = level[i + 1];
      next.push(right ? digest({ type: "hsulab.mesh-group-node/1", left, right }) : left);
    }
    level = await Promise.all(next);
  }
  return level[0];
}

async function signingKeys(signal?: AbortSignal) {
  const chain = await getDeviceChain(signal);
  const [keys, chains] = await Promise.all([chainPasskeys(chain.keys), ownerChainProof(chain)]);
  const passkeys = keys.filter(
    (key) => key.credentialId && !chain.retiredKeyIds.includes(key.keyId),
  );
  if (!passkeys.length || !chains.length)
    throw new SigningError("mesh_passkey", "請先到「簽署裝置」啟用 Passkey。");
  return { passkeys, chains };
}

// Do all I/O and hashing before the click so WebKit retains user activation.
// Keep a private snapshot, including the member list, throughout the ceremony.
export function groupEditorSession() {
  // Reuse the signing chain for one open sheet. Every edit still gets
  // independent salts, a distinct commitment and a fresh challenge.
  let keys: ReturnType<typeof signingKeys> | undefined;
  const controller = new AbortController();
  return {
    close: () => controller.abort(),
    prepare(draft: MeshGroupDraft, signal: AbortSignal) {
      keys ??= signingKeys(controller.signal).catch((error) => {
        keys = undefined;
        throw error;
      });
      return prepareMeshGroup(draft, signal, keys);
    },
  };
}

export async function prepareMeshGroup(
  draft: MeshGroupDraft,
  signal?: AbortSignal,
  keys?: ReturnType<typeof signingKeys>,
) {
  signal?.throwIfAborted();
  const { groupId, version, prevHash, name } = draft;
  const members = [...draft.members];
  if (!name.trim()) throw new SigningError("mesh_group_name", "請輸入群組名稱。");
  if (
    !uuid.test(groupId) ||
    members.some((id) => !uuid.test(id)) ||
    new Set(members).size !== members.length ||
    !Number.isSafeInteger(version) ||
    version < 1 ||
    (version === 1
      ? prevHash !== undefined
      : !prevHash ||
        !/^[A-Za-z0-9_-]{43}$/.test(prevHash) ||
        toBase64Url(fromBase64Url(prevHash)) !== prevHash)
  )
    throw new SigningError("mesh_group_invalid", "群組資料有誤，請重新載入。");
  const header = { groupId, version, ...(prevHash ? { prevHash } : {}) };
  const salts = { name: salt(), members: Object.fromEntries(members.map((id) => [id, salt()])) };
  const [{ passkeys, chains }, nameHash, root] = await Promise.all([
    keys ?? signingKeys(signal),
    digest({ type: "hsulab.mesh-group-name/1", name, salt: salts.name }),
    membersRoot(salts.members),
  ]);
  const input = await signingInput({
    type: "hsulab.mesh-group-commitment/1",
    ...header,
    nameHash,
    membersRoot: root,
  });
  signal?.throwIfAborted();
  function unchanged(current: MeshGroupDraft) {
    signal?.throwIfAborted();
    if (
      current.groupId !== groupId ||
      current.version !== version ||
      current.prevHash !== prevHash ||
      current.name !== name ||
      current.members.length !== members.length ||
      members.some((id, index) => current.members[index] !== id)
    )
      throw new SigningError("mesh_group_changed", "群組資料已變更，請重新確認。");
  }
  return {
    headHash: input.challenge,
    async sign(current: MeshGroupDraft, operation?: AbortSignal) {
      operation?.throwIfAborted();
      unchanged(current);
      const signature = await requestSignature(input.challengeBytes, passkeys);
      operation?.throwIfAborted();
      unchanged(current);
      return {
        group: {
          type: "hsulab.machine-group/1" as const,
          ...header,
          name,
          members,
          signers: [signature.keyId],
        },
        salts,
        envelope: { payload: input.payload, signatures: [signature], chains },
      };
    },
  };
}

export type PreparedMeshGroup = Awaited<ReturnType<typeof prepareMeshGroup>>;

export function signMeshGroup(
  draft: MeshGroupDraft,
  prepared: PreparedMeshGroup,
  signal?: AbortSignal,
) {
  return prepared.sign(draft, signal);
}
