import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { AppWindow, Bell, HardDrive, Shield, UserRound, type LucideIcon } from "lucide-react";
import { Row } from "@ncku-hsulab/ui/list";
import { belowPath, SectionLayout } from "@ncku-hsulab/ui/section-layout";
import { getMyNas } from "@/features/nas/client";
import { NasAccountPage } from "@/features/nas/account-page";
import { getNotificationSettings } from "@/features/notifications/client";
import { NotificationSettingsPage, settingsKey } from "@/features/notifications/settings-page";
import { usePathname } from "@/hooks/use-pathname";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import { accountCrumbs } from "./crumbs";
import { AccountPage } from "./pages/account-page";
import { AppConsentsPage } from "./pages/app-consents-page";

type AccountTab = "profile" | "notifications" | "nas" | "apps";

const tabs: {
  value: AccountTab;
  label: string;
  href: RoutePath;
  icon: LucideIcon;
  tour?: string;
}[] = [
  { value: "profile", label: "個人資料", href: "/account", icon: UserRound },
  { value: "notifications", label: "通知設定", href: "/account/notifications", icon: Bell },
  { value: "nas", label: "NAS 帳號", href: "/account/nas", icon: HardDrive, tour: "account-nas" },
  { value: "apps", label: "授權的應用", href: "/account/apps", icon: AppWindow },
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
    ) : tab === "apps" ? (
      <AppConsentsPage />
    ) : (
      <AccountPage me={me} goTo={navigate} onMeChanged={onMeChanged} />
    );
  return (
    <SectionLayout
      label="個人資料頁面"
      title="個人資料"
      crumbs={accountCrumbs()}
      header={
        <PageHeader
          phoneTitle="large"
          breadcrumbs={accountCrumbs()}
          title="個人資料"
          info="帳號資料、通知方式、NAS 帳號與授權的應用。"
          refreshing={refreshing}
        />
      }
      pages={tabs}
      value={tab}
      root="profile"
      phoneRoot="list+content"
      // The phone tab 個人 stands for 帳號安全 too (it is not a tab of its own).
      phoneRows={<Row key="security" icon={Shield} label="帳號安全" href="/security" />}
      // A page below a tab (NAS 帳號 › 密碼): pushed inside the pane on wide screens.
      below={atTab ? null : belowPath(pathname, current.href)}
    >
      {content}
    </SectionLayout>
  );
}
