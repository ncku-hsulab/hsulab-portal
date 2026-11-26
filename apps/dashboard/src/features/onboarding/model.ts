import type { ProviderKey } from "@/api/contract";

export const guideSteps = [
  { key: "passkey", label: "Passkey" },
  { key: "authenticator", label: "驗證器" },
  { key: "linked", label: "連結帳號" },
  { key: "nas", label: "NAS" },
  { key: "sso", label: "單一登入" },
  { key: "routes", label: "應用路由" },
] as const;
export type GuideStep = (typeof guideSteps)[number]["key"];
export type GuideScreen = "welcome" | GuideStep | "finish";

/** done: really set up; todo: the person can do it now; unavailable: not up to them. */
export type StepStatus = "done" | "todo" | "unavailable" | "info" | "unknown";

/** What the account already has, from the same reads the security and NAS pages use. */
export type GuideFacts = {
  passkeys?: number;
  mfa?: { available: boolean; totpEnabled: boolean };
  providers?: { provider: ProviderKey; configured: boolean }[];
  linked?: ProviderKey[];
  nas?: { configured: boolean; status: "APPLYING" | "ACTIVE" | "DISABLED" | "ERROR" | null };
};

export function stepStatus(step: GuideStep, facts: GuideFacts): StepStatus {
  switch (step) {
    case "passkey":
      return facts.passkeys === undefined ? "unknown" : facts.passkeys > 0 ? "done" : "todo";
    case "authenticator":
      if (!facts.mfa) return "unknown";
      if (facts.mfa.totpEnabled) return "done";
      return facts.mfa.available ? "todo" : "unavailable";
    case "linked": {
      if (!facts.providers || !facts.linked) return "unknown";
      const linked = facts.linked;
      const open = facts.providers.filter((item) => item.configured);
      if (open.length > 0 && open.every((item) => linked.includes(item.provider))) return "done";
      return open.some((item) => !linked.includes(item.provider)) ? "todo" : "unavailable";
    }
    case "nas":
      if (!facts.nas) return "unknown";
      return facts.nas.status === "ACTIVE" ? "done" : "unavailable";
    default:
      return "info";
  }
}

export const stepIndex = (step: GuideStep) => guideSteps.findIndex((item) => item.key === step);

export function nextScreen(screen: GuideScreen): GuideScreen {
  if (screen === "welcome") return guideSteps[0].key;
  if (screen === "finish") return "finish";
  return guideSteps[stepIndex(screen) + 1]?.key ?? "finish";
}

export function previousScreen(screen: GuideScreen): GuideScreen {
  if (screen === "welcome") return "welcome";
  if (screen === "finish") return guideSteps[guideSteps.length - 1]!.key;
  return guideSteps[stepIndex(screen) - 1]?.key ?? "welcome";
}

/** Screens in order, so moving between them can slide the right way. */
export const screenOrder = (screen: GuideScreen) =>
  screen === "welcome" ? -1 : screen === "finish" ? guideSteps.length : stepIndex(screen);

const RESUME_KEY = "hsulab:onboarding-step";
const isStep = (value: unknown): value is GuideStep =>
  guideSteps.some((item) => item.key === value);

/** Where to reopen the guide after leaving the page (a GitHub / Discord round trip). */
export function rememberStep(step: GuideStep): void {
  try {
    sessionStorage.setItem(RESUME_KEY, step);
  } catch {
    // Without storage the guide simply does not reopen by itself.
  }
}

export function takeRememberedStep(): GuideStep | null {
  try {
    const value = sessionStorage.getItem(RESUME_KEY);
    sessionStorage.removeItem(RESUME_KEY);
    return isStep(value) ? value : null;
  } catch {
    return null;
  }
}

export function forgetStep(): void {
  try {
    sessionStorage.removeItem(RESUME_KEY);
  } catch {
    // Nothing stored.
  }
}
