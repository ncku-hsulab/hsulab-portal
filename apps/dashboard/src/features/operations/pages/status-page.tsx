import { NotConnected, PageHeader } from "@/components/page-layout";

export function StatusPage() {
  return (
    <>
      <PageHeader title="服務狀態" />
      <NotConnected
        title="狀態來源尚未配置"
        description="尚無服務健康、憑證或備份檢查資料；無法判定系統狀態。"
      />
    </>
  );
}
