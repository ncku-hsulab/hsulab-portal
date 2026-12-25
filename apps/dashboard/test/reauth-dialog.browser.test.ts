import { expect, test } from "bun:test";
import { chrome, fixtureTimeout, runFixture, source } from "./browser-fixture";

/*
 * Re-verification through the mounted dialog (2026-12-25). An email sign-in on an account with a strong
 * method is refused with strong_factor_required: the dialog offers only strong methods and the action
 * runs again afterwards. A strong request that waits behind a recent one gets a dialog of its own.
 */
test.skipIf(!chrome)(
  "a refused action asks for a strong method, then runs again",
  async () => {
    const code = `
import { createRoot } from "react-dom/client";
const check = (condition, message) => { if (!condition) throw new Error(message); };
const wait = async (condition, what) => { const deadline = Date.now() + 8000; while (!condition()) { if (Date.now() > deadline) throw new Error("UI did not settle: " + what); await new Promise((r) => setTimeout(r, 20)); } };
const dialog = () => document.querySelector("[role=dialog]");
const button = (text) => [...(dialog()?.querySelectorAll("button") ?? [])].find((item) => item.textContent?.trim() === text);
const type = (input, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value); input.dispatchEvent(new Event("input", { bubbles: true })); };
let factor = "EMAIL", recent = true, statusReads = 0;
globalThis.fetch = async (input, init) => {
  const path = new URL(typeof input === "string" ? input : input.url, location.href).pathname;
  const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  const until = () => new Date(Date.now() + 600000).toISOString();
  if (path === "/api/v1/me/reauth") {
    statusReads += 1;
    return json({ recentUntil: recent ? until() : null, passkey: false, email: "lin@example.com", mfa: true, strong: factor === "TOTP", oauth: [] });
  }
  if (path === "/api/v1/me/reauth/mfa/verify") {
    const body = JSON.parse(init.body);
    factor = body.recoveryCode ? "RECOVERY" : "TOTP"; recent = true;
    return json({ userId: "u1", recentUntil: until() });
  }
  return json({ error: "not_found" }, 404);
};
const enter = async () => {
  await wait(() => button("驗證器 App 的代碼"), "the authenticator");
  button("驗證器 App 的代碼").click();
  await wait(() => document.getElementById("reauth-totp-code"), "the code field");
  type(document.getElementById("reauth-totp-code"), "123456");
  await wait(() => button("驗證並繼續") && !button("驗證並繼續").disabled, "a complete code");
  button("驗證並繼續").click();
};

try {
  const { ReauthProvider, useReauth } = await import(${source("features/account/reauth/reauth-context.tsx")});
  const { ApiError } = await import(${source("api/client.ts")});
  let guard;
  function Probe() { guard = useReauth(); return null; }
  const root = document.createElement("div");
  document.body.append(root);
  createRoot(root).render(<ReauthProvider userId="u1"><Probe /></ReauthProvider>);
  await wait(() => guard, "the provider");
  const strongAction = (log) => async () => { log.push(factor); if (factor !== "TOTP") throw new ApiError(403, "", "strong_factor_required"); return "added"; };

  // Signed in by email, recently: only the strong method, and the action runs twice in all.
  let log = [];
  let done = guard(strongAction(log));
  await wait(() => dialog() && button("驗證器 App 的代碼"), "the dialog");
  check(!dialog().textContent.includes("寄驗證碼到"), "no email at the strong level");
  check(!dialog().textContent.includes("復原碼"), "no recovery code at the strong level");
  await enter();
  check(await done === "added", "the action finished");
  check(log.join() === "EMAIL,TOTP", "ran again exactly once: " + log.join());
  await wait(() => !dialog(), "the dialog closed");

  // A strong request behind a recent one: the first answer also satisfies it, so nothing is asked twice.
  factor = "EMAIL"; recent = false; statusReads = 0; log = [];
  const first = guard(async () => { if (!recent) throw new ApiError(403, "", "recent_login_required"); return "first"; });
  const second = guard(strongAction(log));
  await enter();
  check(await first === "first", "the recent action finished");
  check(await second === "added", "the strong action finished without a second prompt");
  check(statusReads === 2, "the second request read the status afresh: " + statusReads);
  await wait(() => !dialog(), "the dialog closed again");
  document.body.dataset.result = "PASS";
} catch (error) {
  document.body.dataset.result = String(error?.message ?? error);
}
`;
    const results = await runFixture(code, (process.env.SIZES ?? "375,812;1440,900").split(";"));
    expect(results).toEqual(["PASS", "PASS"]);
  },
  fixtureTimeout(2),
);
