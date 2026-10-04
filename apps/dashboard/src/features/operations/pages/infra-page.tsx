import { request } from "@/api/client";
import { record, text, flag } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { Card, DataState, PageHeader, RefreshButton } from "@/components/page-layout";
import { useResource } from "@/hooks/use-resource";

async function load(signal: AbortSignal): Promise<components["schemas"]["Infrastructure"]> {
  const value = record(await request("/admin/infra", { signal }));
  if (value.ingress !== "Cloudflare Tunnel → Traefik") throw new Error("入口設定無法讀取。");
  return {
    portalOrigin: text(value.portalOrigin),
    websiteOrigin: text(value.websiteOrigin),
    tunnelName: text(value.tunnelName),
    ingress: value.ingress,
    proxyRestricted: flag(value.proxyRestricted),
  };
}
export function InfraPage() {
  const [resource, reload] = useResource(load, ["admin", "infra"]);
  return (
    <>
      <PageHeader title="基礎設施" actions={<RefreshButton onClick={reload} />} />
      {resource.status !== "ready" ? (
        <DataState
          status={resource.status}
          message={resource.status === "error" ? resource.message : undefined}
          onRetry={reload}
        />
      ) : (
        <Card>
          <dl className="divide-y divide-border px-5 text-sm">
            {[
              ["入口", resource.value.ingress],
              ["Tunnel", resource.value.tunnelName],
              ["網站", resource.value.websiteOrigin],
              ["Portal", resource.value.portalOrigin],
              ["代理來源白名單", resource.value.proxyRestricted ? "已啟用" : "未啟用"],
            ].map(([label, value]) => (
              <div key={label} className="grid gap-1 py-4 sm:grid-cols-[8rem_1fr]">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="break-all">{value}</dd>
              </div>
            ))}
          </dl>
        </Card>
      )}
    </>
  );
}
