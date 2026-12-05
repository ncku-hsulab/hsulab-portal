import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Cloudflare Turnstile for sign-in style requests (sign-in codes, guest codes, access requests).
 * The server says whether one is needed (`/auth/challenge`): not when it is off, on a trusted
 * network or in a browser that signed in before. The widget runs invisibly ("interaction-only")
 * and shows itself only when Cloudflare wants a click. Each request gets a fresh token, sent in
 * `X-HsuLab-Challenge`; the server checks it with Cloudflare, bound to the action.
 */

export type ChallengeAction = "sign_in" | "guest_sign_in" | "access_request";
export const CHALLENGE_HEADER = "X-HsuLab-Challenge";

type Turnstile = {
  render(element: HTMLElement, options: Record<string, unknown>): string;
  execute(widget: string): void;
  reset(widget: string): void;
  remove(widget: string): void;
};
declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

let loading: Promise<Turnstile> | null = null;
function loadTurnstile(): Promise<Turnstile> {
  if (window.turnstile) return Promise.resolve(window.turnstile);
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    script.async = true;
    script.onload = () =>
      window.turnstile ? resolve(window.turnstile) : reject(new Error("turnstile"));
    script.onerror = () => {
      loading = null;
      reject(new Error("turnstile"));
    };
    document.head.append(script);
  });
  return loading;
}

/** A token wait gives up after this long; the server then asks again (403 challenge_required). */
const TOKEN_TIMEOUT_MS = 30_000;

export function useChallenge(action: ChallengeAction, language = "zh-tw") {
  const [siteKey, setSiteKey] = useState<string | null>(null);
  // A callback ref: the widget follows its element when a step remounts it.
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  const widget = useRef<{ id: string; api: Turnstile } | null>(null);
  const waiting = useRef<((token: string | null) => void) | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/v1/auth/challenge", {
      credentials: "same-origin",
      cache: "no-store",
      signal: controller.signal,
    })
      .then((response) => (response.ok ? response.json() : { siteKey: null }))
      .then((body: { siteKey?: unknown }) =>
        setSiteKey(typeof body.siteKey === "string" ? body.siteKey : null),
      )
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!siteKey || !container) return;
    let cancelled = false;
    const element = container;
    const settle = (token: string | null) => {
      waiting.current?.(token);
      waiting.current = null;
    };
    loadTurnstile()
      .then((api) => {
        if (cancelled) return;
        const id = api.render(element, {
          sitekey: siteKey,
          action,
          appearance: "interaction-only",
          execution: "execute",
          language,
          callback: (token: string) => settle(token),
          "error-callback": () => settle(null),
          "expired-callback": () => settle(null),
          "timeout-callback": () => settle(null),
        });
        widget.current = { id, api };
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (widget.current) widget.current.api.remove(widget.current.id);
      widget.current = null;
    };
  }, [siteKey, action, language, container]);

  /** Headers for the next request: a fresh token, or none when no challenge is needed. */
  const headers = useCallback(async (): Promise<Record<string, string>> => {
    if (!siteKey) return {};
    const current = widget.current;
    if (!current) return {};
    const token = await new Promise<string | null>((resolve) => {
      const timer = window.setTimeout(() => resolve(null), TOKEN_TIMEOUT_MS);
      waiting.current = (value) => {
        window.clearTimeout(timer);
        resolve(value);
      };
      current.api.reset(current.id);
      current.api.execute(current.id);
    });
    return token ? { [CHALLENGE_HEADER]: token } : {};
  }, [siteKey]);

  // Shown only while Cloudflare asks for a click; otherwise it takes no space.
  const element = <div ref={setContainer} className="flex justify-center empty:hidden" />;
  return { headers, element, active: siteKey !== null };
}

/** What a person reads when the check did not pass. */
export const CHALLENGE_FAILED = "無法完成安全檢查。請重新整理頁面，或換個網路再試。";

/** "N 分鐘" or "N 秒" from a Retry-After in seconds. */
export function waitText(seconds: number): string {
  if (seconds >= 3600) return `${Math.ceil(seconds / 3600)} 小時`;
  if (seconds >= 60) return `${Math.ceil(seconds / 60)} 分鐘`;
  return `${Math.max(1, Math.ceil(seconds))} 秒`;
}
