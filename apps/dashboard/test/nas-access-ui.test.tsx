import { afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { AdminUser } from "../src/api/contract";
import { TooltipProvider } from "@ncku-hsulab/ui/tooltip";
import { ReauthProvider } from "../src/features/account/reauth/reauth-context";
import { NasAdminPage } from "../src/features/nas/admin-page";
import type { NasOverview } from "../src/features/nas/client";
import { NewUserView } from "../src/features/users/components/new-user";
import { UserChangeForm } from "../src/features/users/components/user-views";
import { parseView, viewPath } from "../src/features/users/lib/views";

const previousWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
afterEach(() => {
  if (previousWindow) Object.defineProperty(globalThis, "window", previousWindow);
  else Reflect.deleteProperty(globalThis, "window");
});
const id = "11111111-1111-4111-8111-111111111111";
const user: AdminUser = {
  id,
  username: "member1",
  email: "member@example.org",
  displayName: "Member One",
  status: "PENDING",
  roles: ["member"],
  nasTier: null,
};
function render(children: ReactNode, client = new QueryClient()) {
  try {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ReauthProvider userId={id}>{children}</ReauthProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  } finally {
    client.clear();
  }
}

test("an account's tabs and its changes each round-trip through their own URLs", () => {
  for (const tab of ["overview", "roles", "security", "mailboxes", "nas", "activity"] as const) {
    const view = { name: "user", id, tab } as const;
    expect(parseView(viewPath(view))).toEqual(view);
  }
  for (const section of ["status", "username", "email", "mfa"] as const) {
    const view = { name: "section", id, section } as const;
    expect(parseView(viewPath(view))).toEqual(view);
  }
  // The account's page is its 概覽 tab; old /nas and /roles links open those tabs.
  expect(viewPath({ name: "user", id, tab: "overview" })).toBe(`/admin/users/u/${id}`);
  expect(parseView(`/admin/users/u/${id}/nas`)).toEqual({ name: "user", id, tab: "nas" });
});

test("new account is a stepper: details, roles, NAS access, then a review", () => {
  const html = render(<NewUserView onCreated={() => {}} />);
  for (const label of ["基本資料", "角色", "NAS 存取", "確認", "顯示名稱", "使用者名稱", "下一步"])
    expect(html).toContain(label);
  expect(html).not.toContain("建立帳號");
});

test("NAS editor shows saved desired permission even before activation without requiring supported Portal roles", () => {
  for (const nasTier of [null, "MEMBER", "ADMIN"] as const) {
    const html = render(
      <UserChangeForm
        user={{ ...user, nasTier, roles: ["custom-role"] }}
        change="nas"
        currentUserId={id}
        onDone={() => {}}
        onChanged={() => {}}
      />,
    );
    expect(html).toContain("待啟用帳號先保留權限");
    const selected = html
      .match(/<input\b[^>]*>/g)
      ?.filter((tag) => tag.includes('name="user-nas-tier"') && tag.includes('checked=""'));
    expect(selected).toHaveLength(1);
    expect(selected?.[0]).toContain(`value="${nasTier ?? "NONE"}"`);
  }
});

function nasData(automaticSync: boolean): NasOverview {
  return {
    configured: true,
    automaticSync,
    dsmUrl: "https://nas.example.org",
    smbPath: null,
    clientId: "nas",
    app: null,
    connector: "portal-sync",
    groups: [
      { tier: "MEMBER", groups: ["hsulab-members"], accounts: 1 },
      { tier: "ADMIN", groups: ["hsulab-members", "administrators"], accounts: 0 },
    ],
    items: [
      {
        userId: id,
        username: "hsu_member1_1a2b3c4d",
        portalUsername: "member1",
        displayName: "Member One",
        tier: "MEMBER",
        status: "ERROR",
        userStatus: "PENDING",
        version: 1,
        passwordSetAt: null,
        errorCode: "nas_unavailable",
      },
    ],
  };
}
function renderNas(pathname: string, data: NasOverview) {
  Object.defineProperty(globalThis, "window", {
    value: Object.assign(new EventTarget(), { location: { pathname } }),
    configurable: true,
  });
  const client = new QueryClient();
  client.setQueryData(["nas", "admin"], data);
  return render(<NasAdminPage currentUserId="someone-else" />, client);
}

test("NAS list shows one status line, one notice and deep links; legacy URLs land on it", () => {
  for (const automaticSync of [true, false]) {
    for (const pathname of ["/admin/nas", "/admin/nas/new", `/admin/nas/u/${id}/group`]) {
      const html = renderNas(pathname, nasData(automaticSync));
      // A working connection says nothing (DESIGN.md §6, level 0); only what is off is named.
      expect(html).not.toContain("已連線");
      expect(html).not.toContain("bg-success");
      expect(html).toContain("1 個帳號同步失敗");
      expect(html).toContain(`href="/admin/nas/${id}"`);
      // 帳號 and 設定 are the section's tabs.
      expect(html).toContain('href="/admin/nas/settings"');
      expect(html).toContain('href="/admin/nas?state=ERROR"');
      // SSO setup and the group mapping live behind 設定.
      expect(html).not.toContain("設定 NAS 單一登入");
      expect(html).not.toContain("hsulab-members");
      expect(html).not.toContain("nas_unavailable");
    }
  }
});

test("a NAS account opens as its own page with tier, groups, password and the failure in words", () => {
  const html = renderNas(`/admin/nas/${id}`, nasData(true));
  expect(html).toContain("hsu_member1_1a2b3c4d");
  expect(html).toContain('role="radiogroup" aria-label="NAS 身分"');
  expect(html).toContain("hsulab-members");
  expect(html).toContain("尚未設定");
  expect(html).toContain("連不上 NAS。系統會自動重試。");
  expect(html).toContain(`href="/admin/users/u/${id}"`);
  expect(html).not.toContain("nas_unavailable");
});

test("NAS settings hold the connection, single sign-on setup and the group mapping", () => {
  const html = renderNas("/admin/nas/settings", nasData(false));
  for (const text of ["連線", "portal-sync", "未啟用", "設定 NAS 單一登入", "administrators"])
    expect(html).toContain(text);
});
