import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import type { Me } from "@/api/contract";
import type { RoutePath } from "@/app/routes";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Bell, Shield, UserRound, type LucideIcon } from "lucide-react";
import { Row } from "@ncku-hsulab/ui/list";
import { belowPath, SectionLayout } from "@ncku-hsulab/ui/section-layout";
import { getNotificationSettings } from "@/features/notifications/client";
import { NotificationSettingsPage, settingsKey } from "@/features/notifications/settings-page";
import { usePathname } from "@/hooks/use-pathname";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import { AccountPage } from "./pages/account-page";

type AccountTab = "profile" | "notifications";

const tabs: {
  value: AccountTab;
  label: string;
  href: RoutePath;
  icon: LucideIcon;
}[] = [
  { value: "profile", label: "個人資料", href: "/account", icon: UserRound },
  { value: "notifications", label: "通知設定", href: "/account/notifications", icon: Bell },
];

const tabOf = (route: RoutePath): AccountTab =>
  tabs.find((tab) => tab.href === route)?.value ?? "profile";

/**
 * 個人設定 (/account/**): one header and sub-nav over 個人資料 · 通知設定, kept mounted
 * while only the content changes. The tabs' reads start when the section opens, so switching
 * never waits. Pages below a tab (通知設定 › 紀錄) have their own header and breadcrumbs.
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
  const refreshing = useIsFetching({ queryKey: settingsKey }) > 0;
  useEffect(() => {
    void client.prefetchQuery({
      queryKey: settingsKey,
      queryFn: ({ signal }) => getNotificationSettings(signal),
    });
  }, [client]);

  const content =
    tab === "notifications" ? (
      <NotificationSettingsPage />
    ) : (
      <AccountPage me={me} goTo={navigate} onMeChanged={onMeChanged} />
    );
  return (
    <SectionLayout
      label="個人設定頁面"
      title="個人設定"
      header={<PageHeader phoneTitle="large" title="個人設定" refreshing={refreshing} />}
      pages={tabs}
      value={tab}
      root="profile"
      phoneRoot="list+content"
      // The phone tab 個人 stands for 帳號安全 too (it is not a tab of its own).
      phoneRows={<Row key="security" icon={Shield} label="帳號安全" href="/security" />}
      // A page below a tab (通知設定 › 紀錄): pushed inside the pane on wide screens.
      below={atTab ? null : belowPath(pathname, current.href)}
    >
      {content}
    </SectionLayout>
  );
}
