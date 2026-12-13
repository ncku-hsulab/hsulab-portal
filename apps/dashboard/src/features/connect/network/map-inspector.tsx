import { floatingSurface } from "@ncku-hsulab/ui/surface";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { ArrowDownLeft, ArrowUpRight } from "lucide-react";
import { formatTime } from "@ncku-hsulab/ui/lib/format";
import { CopyRow, Footnote, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { bytesText, rateText } from "@/features/operations/status/model";
import {
  direction,
  entrance,
  groupLabel,
  type Connection,
  type MapNode,
  type MapLink,
} from "./map-model";

const paths = { lan: "區網直連", direct: "直連", relay: "中繼", unknown: "路徑未知" };

function rights(grant: MapLink) {
  return [grant.via, grant.ports, grant.ssh && "SSH 另有授權"].filter(Boolean).join(" · ");
}

function Route({
  from,
  to,
  connection,
  reverse,
}: {
  from: MapNode;
  to: MapNode;
  connection?: Connection;
  reverse?: boolean;
}) {
  const data = direction(connection, from.id);
  return (
    <>
      <ValueRow
        icon={reverse ? ArrowDownLeft : ArrowUpRight}
        label={from.name + " → " + to.name}
        badges={
          <span className="grid min-w-0 basis-full gap-1 text-[13px] font-normal leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {data.grants.length
              ? data.grants.map((grant, index) => <span key={index}>{rights(grant)}</span>)
              : "沒有對應的連入規則"}
          </span>
        }
      />
      {data.bps !== undefined && data.bytes !== undefined && (
        <ValueRow
          label={paths[data.path]}
          detail={"累計 " + bytesText(data.bytes)}
          value={rateText(data.bps)}
        />
      )}
    </>
  );
}

export function MapInspector({
  from,
  to,
  connection,
  onMachine,
}: {
  from: MapNode;
  to?: MapNode;
  connection?: Connection;
  onMachine?: (id: string) => void;
}) {
  const at = connection?.sent?.at ?? connection?.received?.at;
  const offline = !from.online || (to && !to.online);
  const machines = [from, ...(to ? [to] : [])].filter((n) => !entrance(n));
  return (
    <>
      {to && (
        <Section
          caption="雙向權限"
          info="箭頭表示哪一端可發起連線。機器仍會驗證每次請求。速率與累計量來自端點回報，回程流量不代表可反向發起連線。"
          footer={offline ? "端點離線" : at ? "流量更新於 " + formatTime(at) : "尚無流量回報"}
        >
          <Route from={from} to={to} connection={connection} />
          <Route from={to} to={from} connection={connection} reverse />
        </Section>
      )}
      {!to && entrance(from) && <Footnote>選擇目的地，查看入口能連到哪些連接埠。</Footnote>}
      {machines.length > 0 && (
        <Section caption="機器">
          {machines.map((node) => {
            const subtitle = [groupLabel(node), node.address, !node.online && "離線"]
              .filter(Boolean)
              .join(" · ");
            if (node.canOpen && onMachine)
              return (
                <NavigationRow
                  key={node.id}
                  title={node.name}
                  subtitle={subtitle}
                  onClick={() => onMachine(node.id)}
                />
              );
            if (node.address)
              return (
                <CopyRow
                  key={node.id}
                  label={node.name}
                  value={node.address}
                  detail={groupLabel(node)}
                />
              );
            return <ValueRow key={node.id} label={node.name} detail={subtitle} />;
          })}
        </Section>
      )}
    </>
  );
}

export function MapSummary({ nodes }: { nodes: MapNode[] }) {
  const lab = nodes.filter((n) => n.kind === "LAB");
  const personal = nodes.filter((n) => n.kind === "PERSONAL");
  const count = (group: MapNode[]) =>
    group.filter((n) => n.online).length + " / " + group.length + " 線上";
  return (
    <Section caption="網路概況" footer="選取連線，查看雙向權限與流量。">
      <ValueRow label="實驗室機器" value={count(lab)} />
      <ValueRow label="個人機器" value={count(personal)} />
    </Section>
  );
}

// The full inspector sits below the map on smaller displays. Preview both
// directions while pointing at a line without shifting its hit area.
export function PairPreview({ from, to, pair }: { from: MapNode; to: MapNode; pair: Connection }) {
  return (
    <div
      aria-hidden
      className={cn(
        floatingSurface,
        "pointer-events-none absolute inset-x-0 top-full mx-auto grid max-w-sm gap-2 px-4 py-3 text-[13px] @min-[48rem]:hidden",
      )}
    >
      {[
        [from, to],
        [to, from],
      ].map(([source, target]) => {
        const data = direction(pair, source.id);
        return (
          <div key={source.id}>
            <p className="truncate font-medium">
              {source.name} → {target.name}
            </p>
            <div className="flex gap-2 text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">
                {data.grants.map((g) => g.ports).join("、") || "未設定"}
              </span>
              {data.bps !== undefined && (
                <span className="shrink-0 tabular-nums">
                  {paths[data.path]} · {rateText(data.bps)}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
