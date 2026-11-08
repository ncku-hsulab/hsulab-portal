import { afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import type { AdminUser } from "../src/api/contract";
import { TooltipProvider } from "../src/components/ui/tooltip";
import { ReauthProvider } from "../src/features/account/reauth/reauth-context";
import { NasAdminPage } from "../src/features/nas/admin-page";
import type { NasOverview } from "../src/features/nas/client";
import { NewUserView, UserSectionView } from "../src/features/users/components/user-views";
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

test("NAS and username user sections both round-trip through their own URLs", () => {
  for (const section of ["nas", "username"] as const) {
    const view = { name: "section", id, section } as const;
    expect(parseView(viewPath(view))).toEqual(view);
  }
});

test("new account exposes all three NAS choices and defaults to no provisioning", () => {
  const html = render(<NewUserView back={() => {}} onCreated={() => {}} />);
  for (const label of ["不開通", "NAS 一般成員", "NAS 管理員", "完成 email 驗證後自動開通 NAS"])
    expect(html).toContain(label);
  const selected = html
    .match(/<input\b[^>]*>/g)
    ?.filter((tag) => tag.includes('name="user-nas-tier"') && tag.includes('checked=""'));
  expect(selected).toHaveLength(1);
  expect(selected?.[0]).toContain('value="NONE"');
});

test("NAS editor shows saved desired permission even before activation without requiring supported Portal roles", () => {
  for (const nasTier of [null, "MEMBER", "ADMIN"] as const) {
    const html = render(
      <UserSectionView
        user={{ ...user, nasTier, roles: ["custom-role"] }}
        section="nas"
        currentUserId={id}
        back={() => {}}
        onChanged={() => {}}
        onMeChanged={async () => {}}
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

test("NAS overview and legacy manual URLs show sync status and user links while retaining global SSO setup", () => {
  for (const automaticSync of [true, false]) {
    for (const pathname of ["/admin/nas", "/admin/nas/new", `/admin/nas/u/${id}/group`]) {
      Object.defineProperty(globalThis, "window", {
        value: Object.assign(new EventTarget(), { location: { pathname } }),
        configurable: true,
      });
      const client = new QueryClient();
      const data: NasOverview = {
        configured: true,
        automaticSync,
        dsmUrl: "https://nas.example.org",
        smbPath: null,
        clientId: "nas",
        app: null,
        connector: null,
        groups: [],
        items: [
          {
            userId: id,
            username: "member1",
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
      client.setQueryData(["nas", "admin"], data);
      const html = render(<NasAdminPage />, client);
      expect(html).toContain(automaticSync ? "自動同步已啟用" : "自動同步尚未啟用");
      expect(html).toContain(`href="/admin/users/u/${id}/nas"`);
      expect(html).toContain("同步失敗");
      expect(html).toContain("設定 NAS 單一登入");
      expect(html).not.toContain("開通帳號");
      expect(html).not.toContain("允許 NAS 存取");
      expect(html).not.toContain('name="nas-tier"');
      expect(html).not.toContain("nas_unavailable");
    }
  }
});
