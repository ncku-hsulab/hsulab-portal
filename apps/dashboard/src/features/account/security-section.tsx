import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getOAuthProviders } from "@/api/client";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import {
  AppWindow,
  Bot,
  SquareTerminal,
  LayoutList,
  Link2,
  MonitorSmartphone,
  Smartphone,
  type LucideIcon,
} from "lucide-react";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { TabCount } from "@ncku-hsulab/ui/resource-tabs";
import { belowPath, SectionLayout } from "@ncku-hsulab/ui/section-layout";
import { MyTokensPage } from "@/features/access-tokens/tokens-page";
import { DeviceLinkRoutes } from "@/features/connect/signing-devices/device-link-routes";
import { usePathname } from "@/hooks/use-pathname";
import { AppConsentsPage } from "./pages/app-consents-page";
import { AuthenticatorPage } from "./pages/authenticator-page";
import { LinkedAccountsPage } from "./pages/linked-accounts-page";
import { PasskeysPage } from "./pages/passkeys-page";
import { SecurityOverviewPage, useSecurityChecks } from "./pages/security-overview-page";
import { SessionsPage } from "./pages/sessions-page";
import { CliSessionsPage } from "./pages/cli-sessions-page";
import { pendingChecks } from "./security-checks";

type SecurityTab =
  | "overview"
  | "passkeys"
  | "authenticator"
  | "linked"
  | "sessions"
  | "tokens"
  | "cli"
  | "apps"
  | "devices";

/** The sub-pages; `tour` keeps the guided tour's anchors on the tabs themselves. */
const tabs: {
  value: SecurityTab;
  label: string;
  href: RoutePath;
  icon: LucideIcon;
  tour?: string;
}[] = [
  { value: "overview", label: "概覽", href: "/security", icon: LayoutList },
  {
    value: "passkeys",
    label: "Passkey",
    href: "/security/passkeys",
    icon: PasskeyIcon,
    tour: "security-passkey",
  },
  {
    value: "authenticator",
    label: "驗證器",
    href: "/security/authenticator",
    icon: Smartphone,
    tour: "security-authenticator",
  },
  {
    value: "linked",
    label: "連結帳號",
    href: "/security/linked",
    icon: Link2,
    tour: "security-linked",
  },
  {
    value: "sessions",
    label: "登入裝置",
    href: "/security/sessions",
    icon: MonitorSmartphone,
    tour: "security-sessions",
  },
  {
    value: "cli",
    label: "CLI 登入",
    href: "/security/cli-sessions",
    icon: SquareTerminal,
  },
  { value: "tokens", label: "權杖", href: "/security/tokens", icon: Bot },
  { value: "apps", label: "授權的應用", href: "/security/apps", icon: AppWindow },
  // 核准新電腦 (/security/devices/link/…): a ceremony below 登入裝置, never a tab of its own.
  { value: "devices", label: "核准新電腦", href: "/security/devices", icon: MonitorSmartphone },
];

const tabOf = (route: RoutePath): SecurityTab =>
  tabs.find((tab) => tab.href === route)?.value ?? "overview";

/**
 * 帳號安全 (/security/**), a SectionLayout: tabs (or a split view) on wide screens, a drill-in
 * list on phones, where the section's own page is the settings-style overview. Pages below a
 * tab (a Passkey, a token, 建立權杖) have their own header and breadcrumbs: their own screen on
 * phones, pushed inside the pane under the section's header and tabs on wider screens.
 *
 * Every tab's read starts when the section opens, so switching tabs never waits.
 */
export function SecuritySection({
  route,
  me,
  onLogout,
}: {
  route: RoutePath;
  me: Me;
  onLogout: () => void;
}) {
  const pathname = usePathname();
  const tab = tabOf(route);
  const current = tabs.find((item) => item.value === tab)!;
  const atTab = pathname === current.href;
  const client = useQueryClient();
  // The checklist's reads are every tab's reads; its count is the 概覽 badge.
  const { checks } = useSecurityChecks();
  const refreshing =
    useIsFetching({ queryKey: ["account"] }) + useIsFetching({ queryKey: ["access-tokens"] }) > 0;
  useEffect(() => {
    void client.prefetchQuery({
      queryKey: ["oauth-providers"],
      queryFn: ({ signal }) => getOAuthProviders(signal),
    });
  }, [client]);

  let content;
  switch (tab) {
    case "overview":
      content = <SecurityOverviewPage />;
      break;
    case "passkeys":
      content = <PasskeysPage />;
      break;
    case "authenticator":
      content = <AuthenticatorPage />;
      break;
    case "linked":
      content = <LinkedAccountsPage />;
      break;
    case "sessions":
      content = <SessionsPage onLogout={onLogout} />;
      break;
    case "cli":
      content = <CliSessionsPage />;
      break;
    case "tokens":
      content = <MyTokensPage />;
      break;
    case "apps":
      content = <AppConsentsPage />;
      break;
    case "devices":
      content = <DeviceLinkRoutes />;
      break;
  }

  const shown = tabs.filter((item) => item.value !== "devices");
  // 核准新電腦's steps are focus screens of their own, never inside the section.
  if (tab === "devices" && !atTab) return content;
  return (
    <SectionLayout
      label="帳號安全頁面"
      title="帳號安全"
      header={
        <PageHeader
          phoneTitle="large"
          title="帳號安全"
          info={`${me.displayName}（@${me.username}）的登入方式與裝置。`}
          refreshing={refreshing}
        />
      }
      pages={shown.map((item) => ({
        ...item,
        badge: item.value === "overview" ? <TabCount value={pendingChecks(checks)} /> : undefined,
      }))}
      value={tab}
      root="overview"
      phoneRoot="content"
      // A page below a tab (a Passkey, 全部登入裝置, a token): pushed inside the pane on wide
      // screens, its own screen on phones (DESIGN.md §7).
      below={atTab ? null : belowPath(pathname, current.href)}
    >
      {content}
    </SectionLayout>
  );
}
