import { useEffect, useState, type ReactNode } from "react";
import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { Ceremony, CeremonyOverlay } from "@ncku-hsulab/ui/full-screen";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { getDeviceChain } from "../api/client";
import { useConnect } from "../lib/query";
import { enableSigningHref, useSignInPasskeyToEnable } from "../session/sign-in-passkey";
import { ChainBootstrap, hasSigningChain } from "../signing-devices/chain-bootstrap";
import { signerPasskeys } from "./mesh-sign";

/**
 * In front of anything a Passkey has to sign: shows `children` once the person has a Passkey that
 * signs. Without a signing chain it is set up here and the task goes on; when only computers sign,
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
  const [chain, retry] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    refreshMs: waiting ? 3000 : undefined,
  });
  const value = chain.status === "ready" ? chain.value : null;
  const [state, setState] = useState<"checking" | "chain" | "passkey" | "ready">("checking");
  useEffect(() => {
    if (!value) return;
    let live = true;
    void (async () => {
      const next = !hasSigningChain(value)
        ? "chain"
        : (await signerPasskeys(value)).length
          ? "ready"
          : "passkey";
      if (!live) return;
      setState(next);
      setWaiting(next === "passkey");
    })();
    return () => {
      live = false;
    };
  }, [value]);
  const enable = useSignInPasskeyToEnable(state === "passkey");

  if (state === "ready") return children;
  const failed = chain.status === "error";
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
