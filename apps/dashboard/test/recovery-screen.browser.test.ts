import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { chrome, fixtureTimeout, pkg, runFixture, source } from "./browser-fixture";

const reactQuery = JSON.stringify(
  Bun.resolveSync("@tanstack/react-query", fileURLToPath(new URL("../", import.meta.url))),
);

/*
 * The MFA-reset recovery screen (issue #1, 2026-12-10): Passkey first, the authenticator second. A
 * new Passkey ends on 「已新增 Passkey」 and 重新登入 signs out; 改用驗證器 opens the setup at once,
 * and 取消 there comes back to the choice. Portal's API and the browser's Passkey sheet are stubbed.
 */
test.skipIf(!chrome)(
  "recovery screen offers a Passkey first, then the authenticator",
  async () => {
    const code = `
import { createRoot } from "react-dom/client";
const check = (condition, message) => { if (!condition) throw new Error(message); };
const wait = async (condition, what) => { const deadline = Date.now() + 8000; while (!condition()) { if (Date.now() > deadline) throw new Error("UI did not settle: " + what); await new Promise((r) => setTimeout(r, 20)); } };
const button = (text) => [...document.querySelectorAll("button")].find((item) => item.textContent?.trim() === text);
const calls = [];
globalThis.fetch = async (input, init) => {
  const path = new URL(typeof input === "string" ? input : input.url, location.href).pathname;
  calls.push((init?.method ?? "GET") + " " + path);
  const json = (body) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  if (path === "/api/v1/me/passkeys/options")
    return json({ challengeId: "c1", options: { challenge: "AAAA", rp: { name: "HsuLab", id: location.hostname }, user: { id: "AAAA", name: "lin", displayName: "林" }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], timeout: 60000 } });
  if (path === "/api/v1/me/passkeys/verify")
    return json({ id: "6f1e0c4a-2b3f-4a5e-9c6d-8e7f6a5b4c3d", nickname: null, provider: null, deviceType: "multiDevice", backedUp: true, createdAt: new Date().toISOString(), lastUsedAt: null, credentialId: "AAAA", publicKey: "AAAA", canSign: true });
  if (path === "/api/v1/me/mfa")
    return json({ available: true, totpEnabled: false, confirmedAt: null, recoveryCodesRemaining: 0 });
  if (path === "/api/v1/me/mfa/totp/setup")
    return json({ secret: "JBSWY3DPEHPK3PXP", uri: "otpauth://totp/HsuLab:lin?secret=JBSWY3DPEHPK3PXP&issuer=HsuLab" });
  return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json" } });
};
// The browser's Passkey sheet: a credential the client accepts as a PublicKeyCredential.
navigator.credentials.create = async () => {
  const credential = Object.create(PublicKeyCredential.prototype);
  Object.defineProperty(credential, "toJSON", { value: () => ({ id: "AAAA", rawId: "AAAA", type: "public-key",
    response: { clientDataJSON: "AAAA", attestationObject: "AAAA", transports: ["internal"] }, clientExtensionResults: {} }) });
  return credential;
};

try {
  const { RecoveryScreen } = await import(${source("features/account/pages/recovery-screen.tsx")});
  const { ReauthProvider } = await import(${source("features/account/reauth/reauth-context.tsx")});
  const { FullScreenProvider } = await import(${pkg("full-screen")});
  const { TooltipProvider } = await import(${pkg("tooltip")});
  const { QueryClient, QueryClientProvider } = await import(${reactQuery});
  let signedOut = 0;
  function mount() {
    const root = document.createElement("div");
    document.body.append(root);
    const app = createRoot(root);
    app.render(
      <QueryClientProvider client={new QueryClient()}><TooltipProvider><FullScreenProvider>
        <ReauthProvider userId="u1"><RecoveryScreen onSignOut={async () => { signedOut += 1; }} /></ReauthProvider>
      </FullScreenProvider></TooltipProvider></QueryClientProvider>,
    );
    return () => { app.unmount(); root.remove(); };
  }

  // Passkey first: the primary action, with the authenticator as the quiet one after it.
  let unmount = mount();
  await wait(() => button("新增 Passkey") && button("改用驗證器"), "the two choices");
  check(button("新增 Passkey").compareDocumentPosition(button("改用驗證器")) & Node.DOCUMENT_POSITION_FOLLOWING, "Passkey comes before the authenticator");
  check(document.body.textContent.includes("重新設定登入方式"), "the title");
  button("新增 Passkey").click();
  await wait(() => document.body.textContent.includes("已新增 Passkey"), "the done step");
  check(calls.includes("POST /api/v1/me/passkeys/options") && calls.includes("POST /api/v1/me/passkeys/verify"), "the registration ran: " + calls.join(", "));
  check(!calls.some((call) => call.includes("connect-token")), "this session has no Connect: " + calls.join(", "));
  check(localStorage.getItem("hsulab:join-passkey") === "6f1e0c4a-2b3f-4a5e-9c6d-8e7f6a5b4c3d", "the Passkey joins after the next sign-in");
  await wait(() => button("重新登入"), "重新登入");
  button("重新登入").click();
  await wait(() => signedOut === 1, "signing out to sign in again");
  unmount();

  // The authenticator: its setup opens at once, and 取消 returns to the choice.
  unmount = mount();
  await wait(() => button("改用驗證器"), "改用驗證器");
  button("改用驗證器").click();
  await wait(() => document.body.textContent.includes("加入驗證器 App"), "the setup's first step");
  check(!button("設定驗證器"), "no status rows before the setup");
  check(calls.includes("POST /api/v1/me/mfa/totp/setup"), "the setup started");
  button("取消").click();
  await wait(() => button("新增 Passkey"), "back to the choice");
  unmount();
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
