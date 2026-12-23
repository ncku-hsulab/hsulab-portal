import { floatingSurface } from "@ncku-hsulab/ui/surface";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { ArrowDownLeft, ArrowUpRight, KeyRound } from "lucide-react";
import { formatTime } from "@ncku-hsulab/ui/lib/format";
import {
  ActionRow,
  CopyRow,
  Footnote,
  NavigationRow,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { bytesText, rateText } from "@/features/operations/status/model";
import {
  direction,
  entrance,
  groupLabel,
  type Connection,
  type MapNode,
  type MapLink,
} from "./map-model";
import { sshRuleWords } from "./model";

/** How the traffic travels; an unknown path is not worth a word. */
const paths = { lan: "區網直連", direct: "直連", relay: "經由 HsuLab 轉送", unknown: null };

function rights(grant: MapLink) {
  return [grant.ports, grant.via, grant.ssh && sshRuleWords[grant.ssh]].filter(Boolean).join(" · ");
}

function Route({
  from,
  to,
  connection,
  reverse,
  onRequest,
}: {
  from: MapNode;
  to: MapNode;
  connection?: Connection;
  reverse?: boolean;
  /** 請求存取, when the viewer may ask for the way that is closed. */
  onRequest?: () => void;
}) {
  const data = direction(connection, from.id);
  return (
    <>
      <ValueRow
        icon={reverse ? ArrowDownLeft : ArrowUpRight}
        label={`${from.name} ${data.grants.length ? "可以" : "不能"}連到 ${to.name}`}
        tone={data.grants.length ? "default" : "muted"}
        badges={
          data.grants.length > 0 && (
            <span className="grid min-w-0 basis-full gap-1 text-[13px] font-normal leading-5 text-muted-foreground [overflow-wrap:anywhere]">
              {data.grants.map((grant, index) => (
                <span key={index}>{rights(grant)}</span>
              ))}
            </span>
          )
        }
      />
      {!data.grants.length && onRequest && (
        <ActionRow icon={KeyRound} label="請求存取" onClick={onRequest} />
      )}
      {data.bps !== undefined && data.bytes !== undefined && (
        <ValueRow
          label={paths[data.path] ?? "流量"}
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
  requestFor,
}: {
  from: MapNode;
  to?: MapNode;
  connection?: Connection;
  onMachine?: (id: string) => void;
  /** Asks for access to `to` from `from`; undefined where the viewer has nothing to ask. */
  requestFor?: (from: MapNode, to: MapNode) => (() => void) | undefined;
}) {
  const at = connection?.sent?.at ?? connection?.received?.at;
  const offline = [from, ...(to ? [to] : [])].filter((n) => !n.online).map((n) => n.name);
  const machines = [from, ...(to ? [to] : [])].filter((n) => !entrance(n));
  return (
    <>
      {to && (
        <Section
          caption="連線"
          info="每一列是一個方向：前面的機器能不能主動連到後面的。機器仍會驗證每次連線。流量由兩端回報；有回程流量不代表能反向連線。"
          footer={
            offline.length
              ? `${offline.join("、")} 離線`
              : at
                ? "流量更新於 " + formatTime(at)
                : "尚無流量回報"
          }
        >
          <Route from={from} to={to} connection={connection} onRequest={requestFor?.(from, to)} />
          <Route
            from={to}
            to={from}
            connection={connection}
            onRequest={requestFor?.(to, from)}
            reverse
          />
        </Section>
      )}
      {!to && entrance(from) && <Footnote>再選一台機器，看能不能連線。</Footnote>}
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
    <Section caption="網路概況" footer="選兩台機器，看能不能連線。">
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
              {source.name} {data.grants.length ? "可以" : "不能"}連到 {target.name}
            </p>
            <div className="flex gap-2 text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">
                {data.grants.map((g) => g.ports).join("、")}
              </span>
              {data.bps !== undefined && (
                <span className="shrink-0 tabular-nums">
                  {[paths[data.path], rateText(data.bps)].filter(Boolean).join(" · ")}
                </span>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
