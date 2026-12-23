import { getDeviceChain } from "../api/client";
import { obj } from "../api/parse";
import { connectRequest } from "../api/request";
import type { DeviceChain } from "../api/types";
import {
  chainPasskeys,
  ownerChainProof,
  type ChainPasskey,
  type WebAuthnSignature,
} from "./ceremony";
import { SigningError } from "./document";
import type { PreparedMesh } from "./mesh";

/*
 * What every Mesh document (a machine's policy, a machine group) needs around its signature. A
 * browser's session key never signs one, so a Passkey of the person's chain does; PasskeyGate
 * makes sure there is one before the editor opens.
 */

export type MeshSigners = { passkeys: ChainPasskey[]; chains: unknown[] };

/** The Passkeys in the chain that still sign. */
export async function signerPasskeys(
  chain: Pick<DeviceChain, "keys" | "retiredKeyIds">,
): Promise<ChainPasskey[]> {
  const keys = await chainPasskeys(chain.keys);
  return keys.filter((key) => key.credentialId && !chain.retiredKeyIds.includes(key.keyId));
}

export async function meshSigners(signal?: AbortSignal): Promise<MeshSigners & { userId: string }> {
  const chain = await getDeviceChain(signal);
  const [passkeys, chains] = await Promise.all([signerPasskeys(chain), ownerChainProof(chain)]);
  if (!passkeys.length || !chains.length)
    throw new SigningError("mesh_passkey", "還沒有能簽署的 Passkey，請先開啟 Passkey 簽署。");
  return { passkeys, chains, userId: chain.userId };
}

/** Uploads one signed Mesh policy and checks that Connect stored exactly what was reviewed. */
export async function uploadMeshPolicy(
  machineId: string,
  version: number,
  review: PreparedMesh,
  signature: WebAuthnSignature,
  chains: unknown[],
  signal?: AbortSignal,
) {
  const result = obj(
    await connectRequest(`/machines/${encodeURIComponent(machineId)}/policy`, {
      method: "POST",
      body: { payload: review.payload, signatures: [signature], chains },
      signal,
    }),
  );
  if (
    result.headHash !== review.headHash ||
    result.machineId !== machineId ||
    result.version !== version
  )
    throw new SigningError("mesh_response", "無法核對儲存結果，請重新開啟設定。");
}
