import type { ProviderKey } from "@/api/contract";
import type { RoutePath } from "@/app/routes";

/** The account setup the tour center lists; each item opens the page that does it. */
export const setupItems = [
  { key: "passkey", label: "Passkey", path: "/security/passkeys" },
  { key: "authenticator", label: "驗證器與復原碼", path: "/security/authenticator" },
  { key: "linked", label: "GitHub、Discord", path: "/security/linked" },
  { key: "nas", label: "NAS 帳號", path: "/account/nas" },
] as const satisfies readonly { key: string; label: string; path: RoutePath }[];
export type SetupKey = (typeof setupItems)[number]["key"];

/** done: really set up; todo: the person can do it now; unavailable: not up to them. */
export type SetupStatus = "done" | "todo" | "unavailable" | "unknown";

/** What the account already has, from the same reads the security and NAS pages use. */
export type SetupFacts = {
  passkeys?: number;
  mfa?: { available: boolean; totpEnabled: boolean };
  providers?: { provider: ProviderKey; configured: boolean }[];
  linked?: ProviderKey[];
  nas?: { configured: boolean; status: "APPLYING" | "ACTIVE" | "DISABLED" | "ERROR" | null };
};

export function setupStatus(item: SetupKey, facts: SetupFacts): SetupStatus {
  switch (item) {
    case "passkey":
      return facts.passkeys === undefined ? "unknown" : facts.passkeys > 0 ? "done" : "todo";
    case "authenticator":
      if (!facts.mfa) return "unknown";
      if (facts.mfa.totpEnabled) return "done";
      return facts.mfa.available ? "todo" : "unavailable";
    case "linked": {
      if (!facts.providers || !facts.linked) return "unknown";
      const linked = facts.linked;
      const open = facts.providers.filter((provider) => provider.configured);
      if (open.length > 0 && open.every((provider) => linked.includes(provider.provider)))
        return "done";
      return open.some((provider) => !linked.includes(provider.provider)) ? "todo" : "unavailable";
    }
    case "nas":
      if (!facts.nas) return "unknown";
      return facts.nas.status === "ACTIVE" ? "done" : "unavailable";
  }
}

/** Items worth listing: NAS only once the person has an account there. */
export const visibleSetupItems = (facts: SetupFacts) =>
  setupItems.filter(
    (item) => item.key !== "nas" || (facts.nas?.configured && facts.nas.status !== null),
  );
