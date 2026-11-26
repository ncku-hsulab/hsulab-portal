import { expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { ReauthProvider } from "../src/features/account/reauth/reauth-context";
import { parseOnboarding } from "../src/features/onboarding/client";
import {
  guideSteps,
  nextScreen,
  previousScreen,
  stepStatus,
} from "../src/features/onboarding/model";
import {
  AuthenticatorStep,
  LinkedStep,
  NasStep,
  RoutesStep,
  SsoStep,
} from "../src/features/onboarding/steps";

const noop = () => {};
function render(children: ReactNode) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ReauthProvider userId="11111111-1111-4111-8111-111111111111">{children}</ReauthProvider>
    </QueryClientProvider>,
  );
}

test("step status follows what the account really has", () => {
  expect(stepStatus("passkey", {})).toBe("unknown");
  expect(stepStatus("passkey", { passkeys: 0 })).toBe("todo");
  expect(stepStatus("passkey", { passkeys: 2 })).toBe("done");
  expect(stepStatus("authenticator", { mfa: { available: false, totpEnabled: false } })).toBe(
    "unavailable",
  );
  expect(stepStatus("authenticator", { mfa: { available: true, totpEnabled: false } })).toBe(
    "todo",
  );
  expect(stepStatus("authenticator", { mfa: { available: true, totpEnabled: true } })).toBe("done");
  const providers = [
    { provider: "github" as const, configured: true },
    { provider: "discord" as const, configured: false },
  ];
  expect(stepStatus("linked", { providers, linked: [] })).toBe("todo");
  // Only providers the server offers count; an unoffered one cannot hold the step open.
  expect(stepStatus("linked", { providers, linked: ["github"] })).toBe("done");
  expect(
    stepStatus("linked", {
      providers: providers.map((item) => ({ ...item, configured: false })),
      linked: [],
    }),
  ).toBe("unavailable");
  expect(stepStatus("nas", { nas: { configured: true, status: null } })).toBe("unavailable");
  expect(stepStatus("nas", { nas: { configured: true, status: "APPLYING" } })).toBe("unavailable");
  expect(stepStatus("nas", { nas: { configured: true, status: "ACTIVE" } })).toBe("done");
  expect(stepStatus("sso", {})).toBe("info");
});

test("screens run welcome, the six steps in order, then finish", () => {
  expect(guideSteps.map((step) => step.key)).toEqual([
    "passkey",
    "authenticator",
    "linked",
    "nas",
    "sso",
    "routes",
  ]);
  const visited = ["welcome" as const];
  let screen = nextScreen("welcome");
  while (screen !== "finish") {
    visited.push(screen as never);
    screen = nextScreen(screen);
  }
  expect(visited).toEqual(["welcome", ...guideSteps.map((step) => step.key)] as never);
  expect(previousScreen("finish")).toBe("routes");
  expect(previousScreen("passkey")).toBe("welcome");
});

test("the onboarding response is checked at the browser boundary", () => {
  const valid = {
    version: 1,
    show: true,
    outcome: null,
    github: { organization: "ncku-hsulab", invites: true },
    appRouteSuffix: "apps.hsulab.net",
  };
  expect(parseOnboarding(valid)).toEqual(valid);
  expect(() => parseOnboarding({ ...valid, outcome: "skipped" })).toThrow();
  expect(() => parseOnboarding({ ...valid, github: null })).toThrow();
  expect(() => parseOnboarding({ ...valid, show: "yes" })).toThrow();
});

test("GitHub invitation copy appears only when membership sync is on", () => {
  const props = {
    providers: [
      { provider: "github" as const, configured: true },
      { provider: "discord" as const, configured: true },
    ],
    linked: [],
    done: false,
    headingRef: null,
  };
  const on = render(
    <LinkedStep {...props} github={{ organization: "ncku-hsulab", invites: true }} />,
  );
  expect(on).toContain("https://github.com/ncku-hsulab");
  expect(on).toContain("邀請你加入實驗室的 GitHub 組織");
  const off = render(
    <LinkedStep {...props} github={{ organization: "ncku-hsulab", invites: false }} />,
  );
  expect(off).not.toContain("GitHub 組織");
  expect(off).not.toContain("github.com/ncku-hsulab");
});

test("route and directory actions are shown to administrators only", () => {
  const member = render(
    <>
      <SsoStep admin={false} goTo={noop} headingRef={null} />
      <RoutesStep admin={false} suffix="apps.hsulab.net" goTo={noop} headingRef={null} />
    </>,
  );
  expect(member).not.toContain('href="/admin/routes"');
  expect(member).not.toContain('href="/admin/apps"');
  expect(member).toContain("請聯絡管理員");
  expect(member).toContain("名稱.apps.hsulab.net");
  const admin = render(
    <>
      <SsoStep admin goTo={noop} headingRef={null} />
      <RoutesStep admin suffix={null} goTo={noop} headingRef={null} />
    </>,
  );
  expect(admin).toContain('href="/admin/routes"');
  expect(admin).toContain('href="/admin/apps"');
  expect(admin).toContain("實驗室網域下的網址");
});

test("authenticator and NAS steps reflect the real state", () => {
  const enabled = render(
    <AuthenticatorStep
      mfa={{ available: true, totpEnabled: true, recoveryCodesRemaining: 7, confirmedAt: null }}
      goTo={noop}
      headingRef={null}
      onLock={noop}
    />,
  );
  expect(enabled).toContain("已完成");
  expect(enabled).toContain("剩 7 組復原碼");
  const off = render(
    <AuthenticatorStep
      mfa={{ available: true, totpEnabled: false, recoveryCodesRemaining: 0, confirmedAt: null }}
      goTo={noop}
      headingRef={null}
      onLock={noop}
    />,
  );
  expect(off).toContain("設定驗證器");
  expect(off).not.toContain("已完成");
  const nas = render(
    <NasStep
      nas={{
        configured: true,
        dsmUrl: "https://nas.example/",
        smbPath: "\\\\nas.example\\home",
        account: {
          userId: "11111111-1111-4111-8111-111111111111",
          username: "member1",
          tier: "MEMBER",
          status: "ACTIVE",
          version: 1,
          passwordSetAt: null,
          errorCode: null,
        },
      }}
      goTo={noop}
      headingRef={null}
    />,
  );
  expect(nas).toContain("member1");
  expect(nas).toContain('href="https://nas.example/"');
  expect(nas).toContain("設定 SMB 密碼");
  expect(
    render(
      <NasStep
        nas={{ configured: true, dsmUrl: "https://nas.example/", smbPath: null, account: null }}
        goTo={noop}
        headingRef={null}
      />,
    ),
  ).toContain("請管理員開通");
});
