import { ChevronRight, X } from "lucide-react";
import { useState } from "react";
import { getPasskeys } from "@/api/client";
import { statusDot, type StatusTone } from "@/components/status-text";
import { getTokens } from "@/features/access-tokens/client";
import { getDeviceChain, listMachines, listRequests } from "@/features/connect/api/client";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { useConnect } from "@/features/connect/lib/query";
import { workspaceAttention, type Attention } from "@/features/overview/model";
import { useResource } from "@/hooks/use-resource";
import { AppLink } from "@/lib/navigate";
import { cn } from "@/lib/utils";

const DISMISSED_KEY = "hsulab:attention-dismissed";
const toneOf: Record<Attention["tone"], StatusTone> = { bad: "bad", warn: "warn", info: "pending" };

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
 * What waits on the person, above the launcher (2026-12-02): an access request to approve, a
 * missing signing device or Passkey, an expiring token. Nothing to do, nothing shown. One line
 * each, opening the page where it is fixed; each can be dismissed.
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
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    enabled: connectUp && needsChain,
  });
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [tokens] = useResource((signal) => getTokens("me", signal), ["access-tokens", "me"]);
  const signingMissing =
    !needsChain || !connectUp
      ? false
      : chain.status === "ready"
        ? !chain.value.keys.some((key) => !key.revokedAt && key.kind !== "MACHINE")
        : chain.status === "error" && chain.code === "no_signer_chain"
          ? true
          : null;
  const [dismissed, setDismissed] = useState(readDismissed);
  const items = workspaceAttention({
    pendingRequests,
    signingMissing,
    passkeys: passkeys.status === "ready" ? passkeys.value.length : null,
    tokens: tokens.status === "ready" ? tokens.value.items : null,
  }).filter((item) => !dismissed.includes(stamp(item)));
  if (!items.length) return null;

  function dismiss(item: Attention) {
    const next = [...dismissed, stamp(item)];
    setDismissed(next);
    writeDismissed(next);
  }
  return (
    <ul
      aria-label="待處理"
      className="-mx-4 mb-4 overflow-hidden bg-card motion-safe:animate-in motion-safe:fade-in-0 sm:mx-0 sm:rounded-2xl"
    >
      {items.map((item) => (
        <li key={item.id} className="flex items-center [&+&]:border-t [&+&]:border-border/80">
          <AppLink
            href={item.href}
            className="group flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2.5 pl-4 transition-colors hover:bg-muted/50 focus-visible:bg-muted/60 focus-visible:outline-none"
          >
            <span
              aria-hidden
              className={cn("size-2 shrink-0 rounded-full", statusDot[toneOf[item.tone]])}
            />
            <span className="min-w-0 flex-1 truncate text-[15px]">{item.title}</span>
            <ChevronRight className="size-4 shrink-0 text-muted-foreground/70" aria-hidden />
          </AppLink>
          <button
            type="button"
            onClick={() => dismiss(item)}
            aria-label={`略過：${item.title}`}
            className="grid size-11 shrink-0 place-items-center text-muted-foreground hover:text-foreground focus-visible:bg-muted/60 focus-visible:outline-none"
          >
            <X className="size-4" aria-hidden />
          </button>
        </li>
      ))}
    </ul>
  );
}
