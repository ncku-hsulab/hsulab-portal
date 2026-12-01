import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getOAuthProviders } from "@/api/client";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { PageHeader } from "@/components/page-layout";
import { ResourceTabs, TabCount } from "@/components/resource-tabs";
import { ViewTransition } from "@/components/view-transition";
import { MyTokensPage } from "@/features/access-tokens/tokens-page";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { SigningDevicesPage } from "@/features/connect/signing-devices/signing-devices-page";
import { usePathname } from "@/hooks/use-pathname";
import { securityCrumbs } from "./crumbs";
import { AuthenticatorPage } from "./pages/authenticator-page";
import { LinkedAccountsPage } from "./pages/linked-accounts-page";
import { PasskeysPage } from "./pages/passkeys-page";
import { SecurityOverviewPage, useSecurityChecks } from "./pages/security-overview-page";
import { SessionsPage } from "./pages/sessions-page";
import { pendingChecks } from "./security-checks";

type SecurityTab =
  | "overview"
  | "passkeys"
  | "authenticator"
  | "linked"
  | "sessions"
  | "tokens"
  | "signing";

/** The sub-nav; `tour` keeps the guided tour's anchors on the tabs themselves. */
const tabs: { value: SecurityTab; label: string; href: RoutePath; tour?: string }[] = [
  { value: "overview", label: "概覽", href: "/security" },
  { value: "passkeys", label: "Passkey", href: "/security/passkeys", tour: "security-passkey" },
  {
    value: "authenticator",
    label: "驗證器",
    href: "/security/authenticator",
    tour: "security-authenticator",
  },
  { value: "linked", label: "連結帳號", href: "/security/linked", tour: "security-linked" },
  { value: "sessions", label: "登入裝置", href: "/security/sessions", tour: "security-sessions" },
  { value: "tokens", label: "存取權杖", href: "/security/tokens" },
  { value: "signing", label: "簽名裝置", href: "/security/signing" },
];

const tabOf = (route: RoutePath): SecurityTab =>
  tabs.find((tab) => tab.href === route)?.value ?? "overview";

/**
 * 帳號安全 (/security/**): one header and sub-nav over every tab, kept mounted while only the
 * content below changes. Pages below a tab (a Passkey, a token, 建立權杖) have their own header
 * and breadcrumbs instead, and slide in.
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
  // 簽名裝置 appears once HsuLab Connect answers (user decision, 2026-11-30).
  const connect = useConnectAvailability() === "up";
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
    case "tokens":
      content = <MyTokensPage />;
      break;
    case "signing":
      content = <SigningDevicesPage />;
      break;
  }

  const shown = tabs.filter((item) => item.value !== "signing" || connect || tab === "signing");
  return (
    // The tab pages route their own sub-pages, so an exiting copy would already show the new
    // page: the new view slides in without keeping the old one.
    <ViewTransition
      viewKey={atTab ? "tabs" : `below/${tab}`}
      depth={atTab ? 0 : 1}
      retainExit={false}
    >
      {atTab ? (
        <>
          <PageHeader
            breadcrumbs={securityCrumbs()}
            title="帳號安全"
            description={`${me.displayName}（@${me.username}）的登入方式、登入中的裝置與存取權杖。`}
            refreshing={refreshing}
          />
          <ResourceTabs
            label="帳號安全頁面"
            value={tab}
            tabs={shown.map((item) => ({
              value: item.value,
              href: item.href,
              label: item.tour ? <span data-tour={item.tour}>{item.label}</span> : item.label,
              badge:
                item.value === "overview" ? <TabCount value={pendingChecks(checks)} /> : undefined,
            }))}
          />
          {content}
        </>
      ) : (
        content
      )}
    </ViewTransition>
  );
}
