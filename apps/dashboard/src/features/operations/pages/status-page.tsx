import { NotConnected, PageHeader } from "@/components/page-layout";

export function StatusPage() {
  return (
    <>
      <PageHeader eyebrow="管理" title="服務狀態" description="服務健康、憑證與備份檢查。" />
      <NotConnected
        title="狀態來源尚未配置"
        description="尚無服務健康、憑證或備份檢查資料；無法判定系統狀態。"
      />
    </>
  );
}
