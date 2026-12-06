import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { getSessions } from "@/api/client";
import type { RoutePath } from "@/app/routes";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Download, Laptop } from "lucide-react";
import { SectionLayout } from "@ncku-hsulab/ui/section-layout";
import { CliDevicesPage } from "./cli-devices-page";
import { CliPage } from "./cli-page";

const tabs = [
  { value: "/cli", label: "安裝與登入", href: "/cli", icon: Download },
  { value: "/cli/devices", label: "裝置", href: "/cli/devices", icon: Laptop },
] satisfies { value: RoutePath; label: string; href: string; icon: typeof Laptop }[];
const crumbs = [
  { label: "我的工作區", href: "/" },
  { label: "hsulab-cli", href: "/cli" },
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
    <SectionLayout<RoutePath>
      label="hsulab-cli 頁面"
      title="hsulab-cli"
      crumbs={crumbs}
      header={
        <PageHeader
          phoneTitle="bar"
          breadcrumbs={crumbs}
          title="hsulab-cli"
          info="在終端機公開服務、管理應用與路由，也能交給 AI agent。"
          refreshing={route === "/cli/devices" && refreshing}
        />
      }
      pages={tabs}
      value={route}
      root="/cli"
      phoneRoot="list+content"
    >
      {route === "/cli/devices" ? <CliDevicesPage /> : <CliPage />}
    </SectionLayout>
  );
}
