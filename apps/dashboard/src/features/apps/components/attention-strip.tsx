import { Inbox, KeyRound, PenLine, Ticket, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { getPasskeys } from "@/api/client";
import { Callout, CalloutStack } from "@/components/callout";
import { getTokens } from "@/features/access-tokens/client";
import { getDeviceChain, listMachines, listRequests } from "@/features/connect/api/client";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { useConnect } from "@/features/connect/lib/query";
import {
  rootCandidate,
  useRetiredPasskeys,
} from "@/features/connect/signing-devices/chain-bootstrap";
import { useDeviceSetupCallout } from "@/features/device-setup/setup-card";
import { useTourRunning } from "@/features/onboarding/launcher";
import { workspaceAttention, type Attention } from "@/features/overview/model";
import { useResource } from "@/hooks/use-resource";

const DISMISSED_KEY = "hsulab:attention-dismissed";
const iconOf: Record<string, LucideIcon> = {
  "connect-requests": Inbox,
  passkey: KeyRound,
  "signing-passkey-new": KeyRound,
  "signing-device": PenLine,
  tokens: Ticket,
};

/** An item is dismissed as it reads now: a new count or name brings it back. */
const stamp = (item: Attention) => `${item.id}|${item.title}`;

function readDismissed(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(DISMISSED_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

function writeDismissed(stamps: string[]) {
  try {
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(stamps.slice(-20)));
  } catch {
    // Blocked storage: dismissing lasts for this visit only.
  }
}

/**
 * What waits on the person, above the launcher (2026-12-02, cards since 2026-12-06): this
 * device's setup, an access request to approve, a missing signing Passkey, an expiring token.
 * Nothing to do, nothing shown. Each is a card opening the page where it is fixed, dismissible;
 * at most two show, the rest behind 「還有 N 項」. Never while a tour runs: its overlay would dim
 * the cards, and cards arriving would move the field it points at.
 */
export function AttentionStrip({ services }: { services: boolean }) {
  const connectUp = useConnectAvailability() === "up" && services;
  const [machines] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal), {
    enabled: connectUp,
  });
  const [incoming] = useConnect(
    ["requests", "incoming"],
    (signal) => listRequests("incoming", signal),
    { enabled: connectUp },
  );
  const mine = machines.status === "ready" ? machines.value.items.filter((item) => item.mine) : [];
  const pendingRequests =
    incoming.status === "ready"
      ? incoming.value.filter((request) => request.status === "PENDING").length
      : null;
  // Only someone who has to sign (owns a machine or decides requests) needs a signing device.
  const needsChain = mine.length > 0 || (pendingRequests ?? 0) > 0;
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    enabled: connectUp && needsChain,
  });
  const [tokens] = useResource((signal) => getTokens("me", signal), ["access-tokens", "me"]);
  const signingMissing =
    !needsChain || !connectUp
      ? false
      : chain.status === "ready"
        ? !chain.value.keys.some((key) => !key.revokedAt && key.kind !== "MACHINE")
        : chain.status === "error" && chain.code === "no_signer_chain"
          ? true
          : null;
  // A Passkey that stopped signing never starts again (停止簽署 is permanent, v0.1.98).
  const retired = useRetiredPasskeys(
    passkeys.status === "ready" ? passkeys.value : null,
    chain.status === "ready" ? chain.value : null,
  );
  const signing =
    signingMissing !== true
      ? null
      : passkeys.status === "ready" && rootCandidate(passkeys.value, retired)
        ? "open"
        : "add";
  const [dismissed, setDismissed] = useState(readDismissed);
  const items = workspaceAttention({
    pendingRequests,
    signing,
    passkeys: passkeys.status === "ready" ? passkeys.value.length : null,
    tokens: tokens.status === "ready" ? tokens.value.items : null,
  }).filter((item) => !dismissed.includes(stamp(item)));
  const deviceSetup = useDeviceSetupCallout();
  const touring = useTourRunning();
  if (touring) return null;

  function dismiss(item: Attention) {
    const next = [...dismissed, stamp(item)];
    setDismissed(next);
    writeDismissed(next);
  }
  const cards: ReactNode[] = [
    deviceSetup,
    ...items.map((item) => {
      const Icon = iconOf[item.id] ?? KeyRound;
      return (
        <Callout
          key={item.id}
          icon={<Icon />}
          tone={item.tone}
          title={item.title}
          detail={item.detail ?? ""}
          href={item.href}
          dismissLabel={`略過：${item.title}`}
          onDismiss={() => dismiss(item)}
        />
      );
    }),
  ];
  return <CalloutStack label="待處理">{cards}</CalloutStack>;
}
