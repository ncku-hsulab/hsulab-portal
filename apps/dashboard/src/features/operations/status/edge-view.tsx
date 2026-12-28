import { WafEvents } from "./waf-events";
import { Section, ValueRow } from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { WafPolicy } from "./waf-policy";
import { loadNetwork } from "./client";
import { IncidentList } from "./incidents-view";

export function NetworkView() {
  const [resource, reload] = useResource(loadNetwork, ["status", "network"], true, false, 60000);
  if (resource.status !== "ready")
    return (
      <PageState
        status={resource.status}
        message={resource.status === "error" ? resource.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="two-line" rows={3} />}
      />
    );
  const { state, incidents } = resource.value;
  return (
    <>
      <Section
        caption="外網"
        info="由實驗室閘道對外檢查。至少三個不同目標的連線成功率同時低於一半，才會將該時段的對外探測失敗從服務統計排除。無法據此判定是學校或電信商故障。"
      >
        <ValueRow
          label="對外連線"
          value={{ up: "正常", down: "異常", unknown: "無法確認" }[state]}
          tone={state === "down" ? "bad" : "default"}
        />
        <ValueRow
          label="近 30 天異常"
          value={state === "unknown" && !incidents.length ? "—" : incidents.length + " 次"}
        />
      </Section>
      <IncidentList incidents={incidents} />
    </>
  );
}
export function WafView({ query, go }: { query: string; go: (q: string) => void }) {
  const panel = new URLSearchParams(query).get("panel");
  if (panel === "policy" || panel === "groups" || panel === "exceptions")
    return <WafPolicy panel={panel} go={go} />;
  return <WafEvents view={query} go={go} />;
}
