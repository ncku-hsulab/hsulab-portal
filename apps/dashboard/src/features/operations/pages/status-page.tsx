import { loadServiceStatus } from "../client";
import { Card, DataState, PageHeader, RefreshButton } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { useResource } from "@/hooks/use-resource";
import { formatDate } from "@/lib/format-date";

export function StatusPage() {
  const [resource, reload] = useResource(loadServiceStatus, ["admin", "status"]);
  return (
    <>
      <PageHeader title="服務狀態" actions={<RefreshButton onClick={reload} />} />
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : (
        <Card>
          <dl className="divide-y divide-border px-5">
            {resource.value.services.map((service) => (
              <div key={service.key} className="flex items-center justify-between gap-3 py-4">
                <dt>{service.label}</dt>
                <dd>
                  <StatusBadge
                    label={
                      { operational: "正常", unavailable: "無法連線", disabled: "未啟用" }[
                        service.status
                      ]
                    }
                    tone={
                      service.status === "operational"
                        ? "good"
                        : service.status === "disabled"
                          ? "neutral"
                          : "bad"
                    }
                  />
                </dd>
              </div>
            ))}
          </dl>
          <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
            檢查時間 {formatDate(resource.value.checkedAt)}
          </p>
        </Card>
      )}
    </>
  );
}
