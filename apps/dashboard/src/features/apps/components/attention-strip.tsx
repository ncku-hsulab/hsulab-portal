import { Inbox, Ticket, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Callout, CalloutStack } from "@ncku-hsulab/ui/callout";
import { getTokens } from "@/features/access-tokens/client";
import { listRequests } from "@/features/connect/api/client";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { useConnect } from "@/features/connect/lib/query";
import { useGettingStartedCallout } from "@/features/getting-started/setup-card";
import { useTourActive } from "@/features/tours";
import { workspaceAttention, type Attention } from "@/features/overview/model";
import { useResource } from "@/hooks/use-resource";

const DISMISSED_KEY = "hsulab:attention-dismissed";
const iconOf: Record<string, LucideIcon> = {
  "connect-requests": Inbox,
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
 * What waits on the person, above the launcher (2026-12-02, cards since 2026-12-06): 開始使用's
 * one card (完成設定), an access request to approve, an expiring token.
 * Nothing to do, nothing shown. Each is a card opening the page where it is fixed, dismissible;
 * at most two show, the rest behind 「還有 N 項」. Never while a tour runs: its overlay would dim
 * the cards, and cards arriving would move the field it points at.
 */
export function AttentionStrip({ services }: { services: boolean }) {
  const connectUp = useConnectAvailability() === "up" && services;
  const [incoming] = useConnect(
    ["requests", "incoming"],
    (signal) => listRequests("incoming", signal),
    { enabled: connectUp },
  );
  const pendingRequests =
    incoming.status === "ready"
      ? incoming.value.filter((request) => request.status === "PENDING").length
      : null;
  const [tokens] = useResource((signal) => getTokens("me", signal), ["access-tokens", "me"]);
  const [dismissed, setDismissed] = useState(readDismissed);
  const items = workspaceAttention({
    pendingRequests,
    tokens: tokens.status === "ready" ? tokens.value.items : null,
  }).filter((item) => !dismissed.includes(stamp(item)));
  const setup = useGettingStartedCallout();
  const touring = useTourActive();
  if (touring) return null;

  function dismiss(item: Attention) {
    const next = [...dismissed, stamp(item)];
    setDismissed(next);
    writeDismissed(next);
  }
  const cards: ReactNode[] = [
    setup,
    ...items.map((item) => {
      const Icon = iconOf[item.id] ?? Inbox;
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
