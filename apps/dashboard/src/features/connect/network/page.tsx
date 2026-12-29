import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { useListQuery } from "@/hooks/use-list-query";
import { ConsoleRules, PersonalAccess, ruleText } from "./access-rows";
import { myRules } from "../machines/shared-access";
import { Footnote, Section, ValueRow } from "@ncku-hsulab/ui/list";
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

const defaults = { tab: "map", q: "" };

function NetworkContent({ machines, network, usable, nav }: Usable & { nav: ConnectNav }) {
  const [traffic, status] = useTraffic();
  const [{ tab, q: query }, update] = useListQuery(defaults);
  const admin = nav.scope === "console";
  const mode = tab === "acl" || (tab === "manage" && !admin) ? tab : "map";
  const shares = useMemo(() => myRules(network, machines), [network, machines]);
  const personal = useMemo(() => {
    // A console signer or a visible node is not necessarily a grantee.
    return usable.filter((m) => m.mine || m.machine?.permissions.length || shares.has(m.id));
  }, [shares, usable]);
  const visible = admin ? usable : personal;
  const request = useRequestSheet((sent) => nav.go({ name: "request", id: sent.id }));
  const whole = useMemo(() => mapView(network, visible, nav.scope), [network, visible, nav.scope]);
  const view = useMemo(() => searchMap(whole, query), [whole, query]);
  const flows = useMemo(
    () => flowsOf(traffic.items, new Set(whole.mine.map((node) => node.id))),
    [traffic, whole],
  );
  const names = new Map(whole.mine.map((node) => [node.id, node.name]));
  const sheet = useMachineSheet({
    usable: visible,
    network,
    nav,
    onAsk: (id) => {
      const target = requestable(machines, id);
      return target ? () => request.ask(target, newDraft(target.permissions)) : null;
    },
    extra: (id) => {
      const rules = shares.get(id)?.rules.filter((r) => r.ports.length);
      return (
        <>
          {rules?.length ? (
            <Section
              caption="我的存取權"
              footer="只列出適用於你的規則。實際連線還需要機器和服務在線上。"
            >
              {rules.map((r, i) => (
                <ValueRow key={i} label={r.source} detail={ruleText(r)} detailLines={2} />
              ))}
            </Section>
          ) : null}
          <FlowRows flows={flows.get(id)} names={names} />
        </>
      );
    },
  });
  return (
    <>
      <ListToolbar
        scopes={{
          label: "網路檢視",
          value: mode,
          options: [
            { value: "map", label: "網路圖" },
            { value: "acl", label: admin ? "全實驗室規則" : "我能連的" },
            ...(!admin ? [{ value: "manage", label: "設定規則" }] : []),
          ],
          onChange: (tab) => update({ tab, q: "" }),
        }}
        search={{
          value: query,
          onChange: (q) => update({ q }),
          placeholder: mode === "acl" ? "搜尋機器、服務或連接埠" : "搜尋機器或擁有者",
        }}
      />
      {mode === "map" &&
        (status.kind === "failed" || status.kind === "stalled" ? (
          <Footnote className="mb-2">即時流量暫時無法取得。</Footnote>
        ) : traffic.truncated ? (
          <Footnote className="mb-2">只顯示部分連線的流量。</Footnote>
        ) : null)}
      {mode !== "map" ? (
        admin ? (
          <ConsoleRules network={network} query={query} nav={nav} open={sheet.open} />
        ) : (
          <PersonalAccess
            machines={personal}
            shares={shares}
            query={query}
            manage={mode === "manage"}
            nav={nav}
            open={sheet.open}
          />
        )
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
