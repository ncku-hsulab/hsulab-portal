import { NotConnected, PageHeader } from "@/components/page-layout";

export function InfraPage() {
  return (
    <>
      <PageHeader eyebrow="管理" title="基礎設施" description="網域、Tunnel 與代理設定。" />
      <NotConnected
        title="基礎設施尚未連接"
        description="網域、Tunnel、供應商與本地代理目前沒有可顯示的資料來源。"
      />
    </>
  );
}
