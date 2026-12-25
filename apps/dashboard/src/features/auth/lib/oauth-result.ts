import type { ProviderKey } from "@/api/contract";
import { providerLabel } from "@/components/provider-icons";

/** What the portal reported after a GitHub / Discord round trip, taken once from the URL. */
export type OAuthResult =
  | { kind: "linked"; provider: ProviderKey }
  | { kind: "signed-in" }
  | { kind: "second-step" }
  | { kind: "error"; message: string };

const errorText = (code: string, name: string): string =>
  ({
    not_linked: `這個 ${name} 帳號還沒有連結到 HsuLab 帳號。請先用其他方式登入，再到「帳號安全 › 連結帳號」連結。`,
    denied: `已取消 ${name} 授權。`,
    provider: `${name} 暫時無法完成驗證，請稍後再試。`,
    state: "這次登入流程已過期或無效，請重新開始。",
    session: "登入狀態已變更，請重新登入後再連結。",
    strong_factor_required: `請先用 Passkey 或驗證器驗證，再連結 ${name}。`,
    identity_taken: `這個 ${name} 帳號已連結到另一個 HsuLab 帳號。`,
    already_linked: `你已經連結過 ${name} 帳號。`,
    two_factor_off: `這個 ${name} 帳號沒有開啟雙重驗證，請改用其他方式。`,
  })[code] ?? `${name} 驗證沒有完成，請再試一次。`;

/** The result a GitHub / Discord round trip put in the landing page's query. */
export function readOAuthResult(params: URLSearchParams): OAuthResult | null {
  const provider = params.get("provider") ?? params.get("linked") ?? params.get("reauth");
  const name =
    provider === "github" || provider === "discord" ? providerLabel[provider] : "外部帳號";
  const error = params.get("oauth_error");
  if (error) return { kind: "error", message: errorText(error, name) };
  const linked = params.get("linked");
  if (linked === "github" || linked === "discord") return { kind: "linked", provider: linked };
  if (params.has("signed_in")) return { kind: "signed-in" };
  if (params.get("mfa") === "required") return { kind: "second-step" };
  return null;
}

/**
 * Reads and removes the result parameters, so a reload does not show the message again.
 * `returnTo` stays: the app continuation still needs it.
 */
export function takeOAuthResult(): OAuthResult | null {
  const url = new URL(window.location.href);
  const result = readOAuthResult(url.searchParams);
  // A strong-session step-up that succeeded says nothing: the page it returns to just opens.
  if (!result && !url.searchParams.has("reauth")) return null;
  for (const key of ["oauth_error", "provider", "linked", "signed_in", "mfa", "reauth"])
    url.searchParams.delete(key);
  window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  return result;
}
