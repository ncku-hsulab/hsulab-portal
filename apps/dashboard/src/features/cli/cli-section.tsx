import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getSessions } from "@/api/client";
import type { RoutePath } from "@/app/routes";
import { PageHeader } from "@/components/page-layout";
import { ResourceTabs } from "@/components/resource-tabs";
import { CliDevicesPage } from "./cli-devices-page";
import { CliPage } from "./cli-page";

const tabs: { value: RoutePath; label: string }[] = [
  { value: "/cli", label: "安裝與登入" },
  { value: "/cli/devices", label: "裝置" },
];

/**
 * hsulab-cli (/cli, /cli/devices): one header and sub-nav, kept mounted while only the content
 * changes. 裝置's read starts when the section opens, so switching never waits.
 */
export function CliSection({ route }: { route: RoutePath }) {
  const client = useQueryClient();
  const refreshing = useIsFetching({ queryKey: ["account", "sessions"] }) > 0;
  useEffect(() => {
    void client.prefetchQuery({
      queryKey: ["account", "sessions"],
      queryFn: ({ signal }) => getSessions(signal),
    });
  }, [client]);
  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "我的工作區", href: "/" },
          { label: "hsulab-cli", href: "/cli" },
        ]}
        title="hsulab-cli"
        description="在終端機公開服務、管理應用與路由，也能交給 AI agent。"
        refreshing={route === "/cli/devices" && refreshing}
      />
      <ResourceTabs
        label="hsulab-cli 頁面"
        value={route}
        tabs={tabs.map((tab) => ({ ...tab, href: tab.value }))}
      />
      {route === "/cli/devices" ? <CliDevicesPage /> : <CliPage />}
    </>
  );
}
