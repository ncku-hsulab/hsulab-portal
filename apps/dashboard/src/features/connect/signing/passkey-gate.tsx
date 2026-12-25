import { useState, type ReactNode } from "react";
import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { Ceremony, CeremonyOverlay } from "@ncku-hsulab/ui/full-screen";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import type { DeviceKey } from "../api/types";
import { enableSigningHref, useSignInPasskeyToEnable } from "../session/sign-in-passkey";
import { useSigners } from "../signing-devices/active-signers";
import { ChainBootstrap } from "../signing-devices/chain-bootstrap";

/**
 * What comes before a Passkey can sign. `chain`: nothing signs, or the account has no Passkey, so one is set up
 * here. `passkey`: only computers sign, and a Passkey of the account has to be turned on. Pure, for tests.
 */
export function gateStep({
  keys,
  passkeys,
}: {
  keys: readonly Pick<DeviceKey, "kind">[];
  passkeys: readonly unknown[];
}): "ready" | "chain" | "passkey" {
  if (keys.some((key) => key.kind === "PASSKEY")) return "ready";
  return keys.length === 0 || passkeys.length === 0 ? "chain" : "passkey";
}

/**
 * In front of anything a Passkey has to sign: shows `children` once the person has a Passkey that
 * signs. Without one to turn on it is set up here and the task goes on; when only computers sign,
 * one action opens the Passkey page in a new tab, and this goes on by itself once it is turned on.
 */
export function PasskeyGate({
  purpose,
  onCancel,
  children,
}: {
  /** What it is for, after 「就能」: 「分享連接埠」. */
  purpose: string;
  onCancel: () => void;
  children: ReactNode;
}) {
  const [waiting, setWaiting] = useState(false);
  const [signers, retry] = useSigners({ refreshMs: waiting ? 3000 : undefined });
  const state = signers.status === "ready" ? gateStep(signers.value) : "checking";
  if (waiting !== (state === "passkey")) setWaiting(state === "passkey");
  const enable = useSignInPasskeyToEnable(state === "passkey");

  if (state === "ready") return children;
  const failed = signers.status === "error";
  return (
    <CeremonyOverlay open busy={false} onCancel={onCancel}>
      {state === "chain" ? (
        <ChainBootstrap
          eyebrow={purpose}
          purpose={purpose}
          onReady={() => undefined}
          onCancel={onCancel}
        />
      ) : state === "passkey" ? (
        <Ceremony
          phase="idle"
          eyebrow={purpose}
          title="開啟 Passkey 簽署"
          lead="你還沒有能簽署的 Passkey。開啟後會自動繼續。"
          action={{
            label: "前往 Passkey",
            icon: <PasskeyIcon aria-hidden />,
            onClick: () =>
              void window.open(
                enable ? enableSigningHref(enable.passkeyId) : "/security/passkeys",
                "_blank",
                "noopener",
              ),
          }}
          exit={onCancel}
          closeLabel="取消"
        />
      ) : (
        <Ceremony
          phase="idle"
          eyebrow={purpose}
          title={
            failed ? "暫時無法讀取簽署狀態" : <PendingIndicator pending label="正在確認簽署" />
          }
          lead={failed ? "沒有任何變更，請再試一次。" : undefined}
          action={failed ? { label: "再試一次", onClick: retry } : undefined}
          exit={onCancel}
          closeLabel="取消"
        />
      )}
    </CeremonyOverlay>
  );
}
