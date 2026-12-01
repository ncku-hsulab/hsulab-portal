import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { PageHeader } from "@/components/page-layout";
import { ResourceTabs } from "@/components/resource-tabs";
import { ViewTransition } from "@/components/view-transition";
import { getMyNas } from "@/features/nas/client";
import { NasAccountPage } from "@/features/nas/account-page";
import { getNotificationSettings } from "@/features/notifications/client";
import { NotificationSettingsPage, settingsKey } from "@/features/notifications/settings-page";
import { usePathname } from "@/hooks/use-pathname";
import { useNavigate } from "@/lib/navigate";
import { accountCrumbs } from "./crumbs";
import { AccountPage } from "./pages/account-page";

type AccountTab = "profile" | "notifications" | "nas";

const tabs: { value: AccountTab; label: string; href: RoutePath; tour?: string }[] = [
  { value: "profile", label: "個人資料", href: "/account" },
  { value: "notifications", label: "通知設定", href: "/account/notifications" },
  { value: "nas", label: "NAS 帳號", href: "/account/nas", tour: "account-nas" },
];

const tabOf = (route: RoutePath): AccountTab =>
  tabs.find((tab) => tab.href === route)?.value ?? "profile";

/**
 * 個人資料 (/account/**): one header and sub-nav over 個人資料 · 通知設定 · NAS 帳號, kept mounted
 * while only the content changes. The tabs' reads start when the section opens, so switching
 * never waits. Pages below a tab (SMB 密碼) have their own header and breadcrumbs.
 */
export function AccountSection({
  route,
  me,
  onMeChanged,
}: {
  route: RoutePath;
  me: Me;
  onMeChanged: () => Promise<void>;
}) {
  const pathname = usePathname();
  const navigate = useNavigate();
  const client = useQueryClient();
  const tab = tabOf(route);
  const current = tabs.find((item) => item.value === tab)!;
  const atTab = pathname === current.href;
  const refreshing =
    useIsFetching({ queryKey: settingsKey }) + useIsFetching({ queryKey: ["nas", "me"] }) > 0;
  useEffect(() => {
    void client.prefetchQuery({
      queryKey: settingsKey,
      queryFn: ({ signal }) => getNotificationSettings(signal),
    });
    void client.prefetchQuery({
      queryKey: ["nas", "me"],
      queryFn: ({ signal }) => getMyNas(signal),
    });
  }, [client]);

  const content =
    tab === "notifications" ? (
      <NotificationSettingsPage />
    ) : tab === "nas" ? (
      <NasAccountPage />
    ) : (
      <AccountPage me={me} goTo={navigate} onMeChanged={onMeChanged} />
    );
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
            breadcrumbs={accountCrumbs()}
            title="個人資料"
            description="你的帳號資料、通知方式與 NAS 帳號。"
            refreshing={refreshing}
          />
          <ResourceTabs
            label="個人資料頁面"
            value={tab}
            tabs={tabs.map((item) => ({
              value: item.value,
              href: item.href,
              label: item.tour ? <span data-tour={item.tour}>{item.label}</span> : item.label,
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
