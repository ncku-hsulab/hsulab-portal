import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { portText, portNumber } from "../services/types";
import { sshRule, type NetworkSnapshot } from "./model";
import { Footnote, Section, ValueRow, NavigationRow } from "@ncku-hsulab/ui/list";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { EmptyState, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { bytesText, rateText } from "@/features/operations/status/model";
import type { ConnectNav } from "../connect-page";
import { openConnectStream, type LiveStatus } from "../api/live";
import { newDraft, requestable } from "../requests/draft";
import { useRequestSheet } from "../requests/request-sheet";
import { useMachineSheet } from "../services/machine-sheet";
import { useUsable, type Usable } from "../services/use-usable";
import { NetworkMap } from "./map";
import { flowsOf, foundInMap, mapView, searchMap, type Flow } from "./map-model";

const counter = z.number().nonnegative();
const snapshot = z.object({
  truncated: z.boolean().optional(),
  items: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      path: z.enum(["direct", "lan", "relay", "unknown"]),
      txBytes: counter,
      rxBytes: counter,
      txBps: counter,
      rxBps: counter,
      at: z.iso.datetime({ offset: true }),
    }),
  ),
});
type Traffic = z.infer<typeof snapshot>;

/** The network's traffic while the page is on screen. */
function useTraffic(): [Traffic, LiveStatus] {
  const [traffic, setTraffic] = useState<Traffic>({ items: [] });
  const [status, setStatus] = useState<LiveStatus>({ kind: "connecting" });
  useEffect(() => {
    let stop: (() => void) | undefined;
    const sync = () => {
      stop?.();
      stop = undefined;
      setTraffic({ items: [] });
      if (document.visibilityState !== "visible") return;
      stop = openConnectStream("/mesh-network/live", "traffic", (raw) => snapshot.parse(raw), {
        onSample: setTraffic,
        onStatus: (next) => {
          if (next.kind !== "live") setTraffic({ items: [] });
          setStatus(next);
        },
      });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      stop?.();
    };
  }, []);
  return [traffic, status];
}

/** Searching is worth its line only once the machines no longer fit one look. */
const SEARCH_FROM = 16;

function NetworkContent({ machines, network, usable, nav }: Usable & { nav: ConnectNav }) {
  const [traffic, status] = useTraffic();
  const [query, setQuery] = useState("");
  const [mode, setMode] = useState("map");
  const request = useRequestSheet((sent) => nav.go({ name: "request", id: sent.id }));
  const whole = useMemo(() => mapView(network, usable), [network, usable]);
  const view = useMemo(() => searchMap(whole, query), [whole, query]);
  const flows = useMemo(
    () => flowsOf(traffic.items, new Set(whole.mine.map((node) => node.id))),
    [traffic, whole],
  );
  const names = new Map(whole.mine.map((node) => [node.id, node.name]));
  const sheet = useMachineSheet({
    usable,
    network,
    nav,
    onAsk: (id) => {
      const target = requestable(machines, id);
      return target ? () => request.ask(target, newDraft(target.permissions)) : null;
    },
    extra: (id) => <FlowRows flows={flows.get(id)} names={names} />,
  });
  return (
    <>
      <ListToolbar
        scopes={{
          label: "網路檢視",
          value: mode,
          options: [
            { value: "map", label: "網路圖" },
            { value: "acl", label: "存取規則" },
          ],
          onChange: (v) => {
            setMode(v);
            setQuery("");
          },
        }}
        search={
          mode === "acl" || network.nodes.length >= SEARCH_FROM
            ? {
                value: query,
                onChange: setQuery,
                placeholder: mode === "acl" ? "搜尋來源、目的機器或連接埠" : "搜尋機器或擁有者",
              }
            : undefined
        }
      />
      {status.kind === "failed" || status.kind === "stalled" ? (
        <Footnote className="mb-2">即時流量暫時無法取得。</Footnote>
      ) : traffic.truncated ? (
        <Footnote className="mb-2">只顯示部分連線的流量。</Footnote>
      ) : null}
      {mode === "acl" ? (
        <AccessRows network={network} query={query} open={sheet.open} />
      ) : query.trim() && !foundInMap(view, query) ? (
        <EmptyState title={`找不到「${query.trim()}」`} />
      ) : (
        <NetworkMap
          view={view}
          flows={flows}
          onOpen={sheet.open}
          onAdd={() => nav.go({ name: "add" })}
        />
      )}
      {sheet.sheet}
      {request.sheet}
    </>
  );
}

/** How the traffic travels; an unknown path is not worth a word. */
const paths = { lan: "區網直連", direct: "直連", relay: "經由 HsuLab 轉送", unknown: null };

/** The live traffic between my computers and one machine, in its sheet. */
function FlowRows({
  flows,
  names,
}: {
  flows: readonly Flow[] | undefined;
  names: ReadonlyMap<string, string>;
}) {
  if (!flows?.length) return null;
  return (
    <Section caption="流量">
      {flows.map((flow) => (
        <ValueRow
          key={flow.computer}
          label={names.get(flow.computer) ?? "我的電腦"}
          detail={[paths[flow.path], `累計 ${bytesText(flow.bytes)}`].filter(Boolean).join(" · ")}
          value={rateText(flow.out + flow.in)}
        />
      ))}
    </Section>
  );
}

export function NetworkPage({ nav }: { nav: ConnectNav }) {
  const { status, message, value, retry } = useUsable();
  return (
    <PageState
      status={status}
      message={message}
      onRetry={retry}
      skeleton={<ListSkeleton variant="two-line" rows={4} />}
    >
      {value && <NetworkContent {...value} nav={nav} />}
    </PageState>
  );
}

export function AccessRows({
  network,
  query,
  open,
}: {
  network: NetworkSnapshot;
  query: string;
  open: (id: string) => void;
}) {
  const nodes = new Map(network.nodes.map((n) => [n.id, n]));
  const sources = new Map(network.selectors.map((s) => [s.id, s]));
  const words = query.toLowerCase().trim().split(/\s+/);
  const rows = network.grants.flatMap((g, i) => {
    const dest = nodes.get(g.to),
      source = sources.get(g.selector);
    if (!dest || !source) return [];
    const title = source.label + " → " + dest.name;
    const ports =
      g.ports === "all" ? portText(g.ports) : g.ports.map(portNumber).join("、") || "只看狀態";
    const ssh = sshRule(g);
    const status = ssh === "open" ? "有 SSH 規則" : ssh === "closed" ? "未授權 SSH" : "";
    const from = source.members
      .map((id) => nodes.get(id)?.name)
      .filter(Boolean)
      .join(" ");
    const haystack = [title, ports, status, from, dest.owner].join(" ").toLowerCase();
    if (!words.every((w) => haystack.includes(w))) return [];
    return [
      <NavigationRow
        key={i}
        title={title}
        subtitle={[ports, status].filter(Boolean).join(" · ")}
        onClick={() => open(g.to)}
      />,
    ];
  });
  return (
    <Section
      caption={"可見規則 · " + rows.length}
      footer="來源 → 目的機器。規則不代表已連通，SSH 還需要有效的登入帳號。"
    >
      {rows.length ? rows : <ValueRow label="沒有符合的規則" />}
    </Section>
  );
}
