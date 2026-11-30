import { useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { Notice } from "@/components/page-layout";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useResource } from "@/hooks/use-resource";
import { createChainRoot, getDeviceChain, type PasskeyToLink } from "../api/client";
import type { DeviceChain } from "../api/types";
import { Ceremony, FlowHero, passkeyName, type StagePhase } from "../lib/ceremony-stage";
import { portalChainPasskeys } from "../signing/ceremony";
import { chainRootDocument, signingInput } from "../signing/document";
import { SignStage } from "../signing/sign-stage";

/*
 * 「先建立你的簽名裝置」 (first run, 2026-11-30): every flow that ends in a signature checks the
 * person's signing chain up front. With none, it inserts this step instead of an error: one of
 * their Portal Passkeys signs the chain root (the same document as 簽名裝置 › 建立簽名鏈), and the
 * flow continues. Without any Passkey it first offers to add one, here (帳號安全's own
 * registration, behind the usual re-verification). Never a dead end, never "log in".
 */

/** A Portal passkey as Connect's link draft takes it: its COSE public key and credential ID. */
export function linkablePasskey(passkey: Passkey): PasskeyToLink {
  return {
    label: passkey.nickname ?? passkey.provider?.name ?? "Passkey",
    publicKey: passkey.publicKey,
    credentialId: passkey.credentialId,
  };
}

/** Signing keys a person can sign with: everything active but machine keys. Pure, for tests. */
export const hasSigningChain = (chain: Pick<DeviceChain, "keys">) =>
  chain.keys.some((key) => !key.revokedAt && key.kind !== "MACHINE");

/** The Passkey that roots a new chain: the most recently used one. Pure, for tests. */
export function rootCandidate(passkeys: Passkey[]): Passkey | undefined {
  return [...passkeys].sort((a, b) =>
    (b.lastUsedAt ?? b.createdAt).localeCompare(a.lastUsedAt ?? a.createdAt),
  )[0];
}

export function ChainBootstrap({
  eyebrow,
  purpose,
  stepKey = "chain",
  enterFrom,
  onReady,
  onCancel,
  cancelLabel = "取消",
}: {
  eyebrow?: ReactNode;
  /** What the chain is for here: 「核准 gpu3 加入」, 「核准 王小明 的請求」. */
  purpose: string;
  stepKey?: string;
  enterFrom?: "right" | "left";
  /** The chain exists now; the flow continues. */
  onReady: () => void;
  onCancel: () => void;
  cancelLabel?: string;
}) {
  const [passkeys, reloadPasskeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const client = useQueryClient();
  const sensor = passkeyName();
  const hero = (phase: StagePhase = "idle", label = "Passkey") => (
    <FlowHero
      from={{ kind: "passkey", label }}
      to={{ kind: "chain", label: "你的簽名裝置" }}
      link="建立"
      phase={phase}
    />
  );

  if (passkeys.status !== "ready")
    return (
      <Ceremony
        phase="idle"
        stepKey={stepKey}
        enterFrom={enterFrom}
        eyebrow={eyebrow}
        hero={hero()}
        title="先建立你的簽名裝置"
        lead={
          passkeys.status === "error"
            ? "暫時無法讀取你的 Passkey。請再試一次。"
            : "正在檢查你的 Passkey…"
        }
        action={{
          label: "再試一次",
          disabled: passkeys.status === "loading",
          onClick: reloadPasskeys,
        }}
        quiet={[{ label: cancelLabel, onClick: onCancel }]}
        exit={onCancel}
      />
    );

  const root = rootCandidate(passkeys.value);
  if (!root)
    return (
      <AddPasskeyStep
        stepKey={`${stepKey}-passkey`}
        enterFrom={enterFrom}
        eyebrow={eyebrow}
        hero={hero()}
        purpose={purpose}
        cancelLabel={cancelLabel}
        onAdded={reloadPasskeys}
        onCancel={onCancel}
      />
    );

  const label = linkablePasskey(root).label;
  return (
    <SignStage
      stepKey={stepKey}
      enterFrom={enterFrom}
      eyebrow={eyebrow}
      machine="你的帳號"
      hero={(phase) => hero(phase, label)}
      title="先建立你的簽名裝置"
      lead={`用 Passkey「${label}」當第一把簽名裝置，接著就能${purpose}。`}
      actionLabel={`用 ${sensor} 建立簽名裝置`}
      showResult={false}
      backLabel={cancelLabel}
      onBack={onCancel}
      prepare={async () => {
        const chain = await getDeviceChain();
        const passkey = linkablePasskey(root);
        const [input, signers] = await Promise.all([
          signingInput(chainRootDocument(chain.userId, passkey)),
          portalChainPasskeys([root]),
        ]);
        return {
          input,
          chain: signers,
          review: {
            sentence: [{ text: `用 Passkey「${passkey.label}」建立你的簽名鏈。` }],
            rows: [],
            also: [],
            risks: [],
            from: 0,
            to: 0,
          },
        };
      }}
      submit={async (envelope) => {
        await createChainRoot(envelope);
      }}
      onFinish={() => {
        void client.invalidateQueries({ queryKey: ["connect", "device-keys"] }).then(onReady);
      }}
    />
  );
}

/**
 * No Passkey on the account yet: add one right here (帳號安全's registration, behind the usual
 * re-verification), then the flow goes on with it.
 */
export function AddPasskeyStep({
  stepKey,
  enterFrom,
  eyebrow,
  hero,
  purpose,
  cancelLabel = "取消",
  onAdded,
  onCancel,
}: {
  stepKey?: string;
  enterFrom?: "right" | "left";
  eyebrow?: ReactNode;
  hero: ReactNode;
  purpose: string;
  cancelLabel?: string;
  onAdded: () => void;
  onCancel: () => void;
}) {
  const reauth = useReauth();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  return (
    <Ceremony
      phase="idle"
      stepKey={stepKey}
      enterFrom={enterFrom}
      eyebrow={eyebrow}
      hero={hero}
      title="先新增一把 Passkey"
      lead={`你的帳號還沒有 Passkey。新增後它會成為你的第一把簽名裝置，接著就能${purpose}。`}
      notice={error && <Notice tone="error">{error}</Notice>}
      action={{
        label: adding ? "請在裝置上確認…" : "新增 Passkey",
        disabled: adding,
        onClick: () => {
          setAdding(true);
          setError("");
          void reauth(registerPasskey)
            .then(() => onAdded())
            .catch((failure: unknown) => {
              if (!(failure instanceof ReauthCancelled)) setError(passkeyError(failure));
            })
            .finally(() => setAdding(false));
        },
      }}
      quiet={[{ label: cancelLabel, onClick: onCancel, disabled: adding }]}
      exit={adding ? undefined : onCancel}
    />
  );
}
