import { Pane } from "@ncku-hsulab/ui/split-panes";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { SCROLL_ROOT_ID } from "@ncku-hsulab/ui/lib/scroll-root";
import { useMemo, useEffect, useLayoutEffect, useRef } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useCursorList } from "@/hooks/use-cursor-list";
import { AutoLoadRow } from "@ncku-hsulab/ui/auto-load-row";
import { lazy, Suspense, useState } from "react";
import { Globe2, Server, Shield, ShieldBan, ScanSearch, Eye, ListFilter } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  ActionRow,
  ToggleRow,
  FieldRow,
  insetControl,
  Row,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { bursts, type Burst, requests, explainRule, olderCursor } from "./waf-review";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { ExceptionEditor, modes } from "./waf-policy";
import { loadEvents, loadWaf } from "./client";
const Globe = lazy(() => import("./waf-globe"));
type Hit = Awaited<ReturnType<typeof loadEvents>>["items"][number];
const dimensions = { site: "目標服務", country: "來源國家", rule: "攻擊類型" };
type Dimension = keyof typeof dimensions;
const names: Record<string, string> = {
  "hsulab.net": "實驗室官網",
  "portal.hsulab.net": "Portal",
  "grafana.infra.hsulab.net": "Grafana",
  other: "其他主機",
};
const countries = new Intl.DisplayNames(["zh-TW"], { type: "region" });
function country(key: string) {
  return key === "private"
    ? "內網或閘道"
    : /^[A-Z]{2}$/.test(key)
      ? (countries.of(key) ?? key)
      : "無法定位";
}
const categories: Record<string, string> = {
  "911": "非預期 HTTP 方法",
  "913": "自動掃描工具",
  "920": "HTTP 請求政策",
  "921": "標頭或參數異常",
  "922": "上傳格式異常",
  "930": "本機檔案存取",
  "931": "遠端檔案載入",
  "932": "疑似系統命令",
  "933": "疑似 PHP 注入",
  "934": "疑似程式碼注入",
  "941": "疑似跨站腳本",
  "942": "疑似 SQL 注入",
  "943": "工作階段固定",
  "944": "疑似 Java 注入",
};
function describe(name: string) {
  if (name === "hsulab/check") return "手動測試";
  if (name.endsWith("vpatch-env-access")) return "環境設定檔探測";
  if (name.endsWith("vpatch-git-config")) return "版本控制檔案探測";
  if (name === "920420") return "內容類型不在允許清單";
  if (name === "920440") return "副檔名不在允許清單";
  if (name === "920350") return "以 IP 作為主機名稱";
  if (name === "930130") return "敏感檔案路徑探測";
  return categories[name.slice(0, 3)] ?? name.replace("crowdsecurity/vpatch-", "漏洞特徵 · ");
}
function title(dim: Dimension, key: string) {
  return dim === "country" ? country(key) : dim === "rule" ? describe(key) : (names[key] ?? key);
}
const when = (t: number) => new Date(t * 1000).toLocaleString("zh-TW", { hour12: false });
const size = (n: number | null) => (n === null ? "—" : Math.round(n).toLocaleString());
function origin(hit: Hit) {
  return hit.ip === "10.70.50.254" ? "閘道轉送" : country(hit.country);
}
const zoneNames: Record<string, string> = {
  REQUEST_FILENAME: "請求路徑",
  REQUEST_URI: "請求網址",
  REQUEST_METHOD: "HTTP 方法",
  ARGS: "請求參數",
  REQUEST_HEADERS: "請求標頭",
  REQUEST_BODY: "請求本文",
  REQUEST_COOKIES: "Cookie",
};
function RuleReview({ hits }: { hits: Hit[] }) {
  const [active, setActive] = useState<number | null>(null);
  const rules = hits
    .slice()
    .sort((a, b) => Number(b.blocked) - Number(a.blocked))
    .flatMap((h) => h.rules.map((rule) => ({ ...rule, blocked: h.blocked, site: h.site, hit: h })));
  const rule = active === null ? null : rules[active];
  const [reason, check] = rule ? explainRule(rule.name, rule.site) : [];
  return (
    <>
      <Section caption={"命中規則 · " + rules.length}>
        {rules.map((r, i) => (
          <Row
            key={i}
            label={describe(r.name)}
            value={r.blocked ? "攔截" : "觀察"}
            tone={r.blocked ? "bad" : "default"}
            detail={r.name}
            onClick={() => setActive(i)}
          />
        ))}
      </Section>
      <EditSheet
        open={!!rule}
        onOpenChange={(open) => {
          if (!open) setActive(null);
        }}
        title="規則判讀"
      >
        {rule && (
          <>
            <Section caption={rule.blocked ? "攔截依據" : "觀察紀錄"}>
              <div className="space-y-2 px-4 py-3 text-sm leading-relaxed">
                <h3 className="font-semibold">{describe(rule.name)}</h3>
                <p className="break-all font-mono text-xs text-muted-foreground select-text">
                  {rule.name}
                </p>
                <p>{reason}</p>
              </div>
              {rule.zones.length ? (
                rule.zones.map((z) => (
                  <div key={z} className="border-t border-border px-4 py-3 text-sm">
                    <span className="text-muted-foreground">
                      {zoneNames[z.split(".")[0]!] ?? "命中區域"}
                    </span>
                    <p className="break-all font-mono select-text">{z}</p>
                  </div>
                ))
              ) : (
                <p className="px-4 pb-3 text-sm text-muted-foreground">
                  這筆紀錄沒有保存比對位置，無法回推確切欄位。
                </p>
              )}
            </Section>
            {rule.site !== "other" &&
              /^\/[a-zA-Z0-9_./~-]{0,255}$/.test(rule.hit.path) &&
              /^(crowdsecurity\/vpatch-|(?:913|920|921|930|931|932|933|934|941|942)\d{3}$)/.test(
                rule.name,
              ) && (
                <ExceptionEditor
                  key={rule.name}
                  rule={rule.name}
                  event={rule.hit.id}
                  path={rule.hit.path}
                  method={rule.hit.method}
                  site={rule.site}
                />
              )}
            <Section
              caption="如何排查誤判"
              footer="規則命中無法證明取得資料或判定違法，還要核對授權與實際影響。"
            >
              <p className="px-4 py-3 text-sm leading-relaxed">{check}</p>
            </Section>
          </>
        )}
      </EditSheet>
    </>
  );
}
function Detail({ hits }: { hits: Hit[] }) {
  const hit = hits.find((h) => h.blocked) ?? hits[0];
  if (!hit)
    return (
      <Section>
        <ValueRow label="事件" value="已過期或未找到" />
      </Section>
    );
  const gateway = hit.ip === "10.70.50.254";
  const old = hit.path.includes("…");
  return (
    <>
      <Section
        caption="請求摘要"
        className="mb-3"
        footer={old ? "舊紀錄只保存部分路徑，缺少的片段無法還原。" : undefined}
      >
        <ValueRow
          label={title("site", hit.site)}
          tone={hit.blocked ? "bad" : "default"}
          value={hit.blocked ? "攔截決策 · 403" : "僅觀察"}
        />
        <div className="border-y border-border px-4 py-3 text-sm select-text">
          <span className="mr-2 font-semibold">{hit.method}</span>
          <code className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {hit.site === "other" ? "" : hit.site}
            {hit.path.replace(/(?:\/…)+/g, "/[未保存]")}
          </code>
        </div>
        <ValueRow label="時間" value={when(hit.time)} />
        <ValueRow label={gateway ? "閘道 IP" : "來源 IP"} mono value={hit.ip} />
        <ValueRow label="國家或地區" value={gateway ? "閘道轉送，原始 IP 不明" : origin(hit)} />
      </Section>
      <RuleReview hits={hits} />
      <Section caption="請求標頭與識別碼">
        {Object.entries({ ...hit.headers, "事件 ID": hit.id }).map(([k, v]) => (
          <div key={k} className="border-b border-border px-4 py-3 last:border-0">
            <p className="text-xs text-muted-foreground">{k}</p>
            <p className="mt-1 break-all font-mono text-sm select-text">{v}</p>
          </div>
        ))}
      </Section>
    </>
  );
}
function Summary({ go }: { go: (q: string) => void }) {
  const [state, reload] = useResource(loadWaf, ["admin", "status", "waf"], true, false, 30000);
  const [geo, retry] = useResource(
    (s) => loadEvents("group=country", s),
    ["admin", "waf-events", "country"],
    false,
    true,
  );
  const groups = geo.status === "ready" ? (geo.value.groups ?? []) : [];
  const mapped = groups.filter((g) => g.key.length === 2);
  const unknown = groups.filter((g) => g.key.length !== 2).reduce((n, g) => n + g.total, 0);
  const reduced = useReducedMotion();
  return (
    <>
      <Section caption="近一小時" footer="依監控取樣估算，攔截數不含手動測試。">
        {state.status === "ready" ? (
          <>
            <Row
              label="防護政策"
              icon={Shield}
              value={state.value.engine === false ? "引擎離線" : modes[state.value.mode]}
              onClick={() => go("panel=policy")}
            />
            <ValueRow label="檢查請求" value={size(state.value.checked)} />
            <ValueRow label="攔截請求" value={size(state.value.blocked)} />
            <ValueRow label="手動測試" value={size(state.value.tests)} />
          </>
        ) : (
          <ActionRow label={state.status === "loading" ? "載入中" : "重試"} onClick={reload} />
        )}
      </Section>
      <Section
        caption="來源分布 · 最近 7 天"
        footer={"境外航線依命中類型示意。內網或無法定位 " + size(unknown) + " 筆。"}
      >
        <div className="grid items-center gap-2 p-3 lg:grid-cols-2">
          <Suspense fallback={<div className="aspect-square" />}>
            <Globe groups={mapped} />
          </Suspense>
          <div className="min-w-0">
            {mapped.slice(0, 5).map((g) => (
              <button
                type="button"
                key={g.key}
                className="block w-full rounded-lg px-3 py-2 text-left hover:bg-muted"
                onClick={() => go("country=" + g.key)}
              >
                <span className="flex items-center justify-between gap-2 text-sm font-medium">
                  {country(g.key)}
                  <span className="text-xs tabular-nums text-muted-foreground">
                    攔截 {size(g.blocked)} / {size(g.total)}
                  </span>
                </span>
                <motion.span
                  initial={reduced ? false : { scaleX: 0 }}
                  animate={{ scaleX: 1 }}
                  transition={{ duration: 0.35 }}
                  className="mt-2 block h-1.5 origin-left overflow-hidden rounded-full bg-sky-500"
                  style={{ width: (100 * g.total) / mapped[0]!.total + "%" }}
                >
                  <span
                    className="block h-full bg-orange-500"
                    style={{ width: (100 * g.blocked) / g.total + "%" }}
                  />
                </motion.span>
              </button>
            ))}
            {geo.status === "error" ? (
              <ActionRow label="重新載入來源" onClick={retry} />
            ) : (
              <p className="px-3 text-xs text-muted-foreground">
                {geo.status === "loading"
                  ? "載入中"
                  : mapped.length
                    ? "橘線與叉號為攔截，藍線為觀察。可拖曳地球。"
                    : "尚無可定位的命中紀錄"}
              </p>
            )}
          </div>
        </div>
        <Row
          icon={Globe2}
          label="全部來源"
          value={mapped.length + " 個國家或地區"}
          onClick={() => go("group=country")}
        />
      </Section>
      <Section caption="事件分析">
        <Row label="目標服務" icon={Server} onClick={() => go("group=site")} />
        <Row label="攻擊類型" icon={ListFilter} onClick={() => go("group=rule")} />
        <Row label="攔截紀錄" icon={ShieldBan} onClick={() => go("action=block")} />
        <Row label="觀察紀錄" icon={Eye} onClick={() => go("action=observe")} />
        <Row label="全部事件" icon={ScanSearch} onClick={() => go("panel=list")} />
        <Row label="查驗碼查詢" onClick={() => go("panel=find")} />
      </Section>
    </>
  );
}
function Results({
  query,
  go,
  selected,
}: {
  query: string;
  selected?: string | null;
  go: (q: string) => void;
}) {
  const p = new URLSearchParams(query);
  const event = p.get("event");
  const group = p.get("group");
  const dim = group === "site" || group === "country" || group === "rule" ? group : null;
  const api = new URLSearchParams();
  for (const k of event
    ? ["event"]
    : ["group", "site", "country", "rule", "action", "before", "ref"]) {
    const value = p.get(k);
    if (value) api.set(k, value);
  }
  const key = api.toString();
  if (!event && !dim)
    return <EventList key={key} filters={key} go={go} query={query} selected={selected} />;
  return <Report filters={key} dim={dim} go={go} />;
}
function Report({
  filters: key,
  dim,
  go,
}: {
  filters: string;
  dim: Dimension | null;
  go: (q: string) => void;
}) {
  const [result, reload] = useResource(
    (s) => loadEvents(key, s),
    ["admin", "waf-events", key],
    false,
    true,
  );
  if (result.status === "loading") return <ListSkeleton variant="two-line" rows={5} />;
  if (result.status === "error")
    return (
      <Section>
        <ActionRow label="無法載入，重試" onClick={reload} />
      </Section>
    );
  const { items, groups } = result.value;
  if (!dim) return <Detail hits={items} />;
  return (
    <Section
      caption={dimensions[dim] + " · 最近 7 天"}
      footer="每列顯示攔截與總命中數。同一請求可命中多條規則。"
    >
      {groups?.length ? (
        groups.map((g) => (
          <Row
            key={g.key}
            label={title(dim, g.key)}
            detail={dim === "rule" || dim === "site" ? g.key : undefined}
            value={"攔截 " + size(g.blocked) + " / " + size(g.total)}
            onClick={() => go(new URLSearchParams({ [dim]: g.key }).toString())}
          />
        ))
      ) : (
        <ValueRow label="命中" value="尚無紀錄" />
      )}
    </Section>
  );
}
function EventList({
  filters,
  query,
  go,
  selected,
}: {
  filters: string;
  query: string;
  go: (q: string) => void;
  selected?: string | null;
}) {
  const p = new URLSearchParams(query);
  const list = useCursorList({
    queryKey: ["admin", "waf-list", filters],
    // Refocusing a long investigation would replay every page in sequence.
    refetchOnWindowFocus: false,
    fetchPage: (before, signal) => {
      const params = new URLSearchParams(filters);
      if (before) params.set("before", before);
      return loadEvents(params.toString(), signal);
    },
    items: (page) => page.items,
    nextCursor: (page) => (p.has("ref") ? null : olderCursor(page.items)),
  });
  const [expanded, setExpanded] = useState(new Set<string>());
  const [fold, setFold] = useState(true);
  const hits = useMemo(() => requests(list.items), [list.items]);
  const rows = useMemo(
    () => (fold ? bursts(hits, expanded, selected) : hits),
    [hits, fold, expanded, selected],
  );
  if (list.status === "loading") return <ListSkeleton variant="two-line" rows={5} />;
  if (list.status === "error")
    return (
      <Section>
        <ActionRow label="無法載入，重試" onClick={list.reload} />
      </Section>
    );
  // A burst can span hundreds of pages. Bound automatic reads even when it fits in one row.
  const pausePaging = fold && list.items.length >= 500 && rows.length * 5 < list.items.length;
  const context = (["site", "country", "rule"] as const)
    .filter((k) => p.has(k))
    .map((k) => title(k, p.get(k)!))
    .join(" · ");
  return (
    <Section
      caption={
        context ||
        (p.has("ref")
          ? "查驗結果"
          : p.get("action") === "block"
            ? "攔截紀錄"
            : p.get("action") === "observe"
              ? "觀察紀錄"
              : "全部事件")
      }
      footer="最多保留 7 天。點選一筆命中可查看同一請求的所有判定。"
    >
      <ActionRow label="重新整理" onClick={list.reload} />
      <ToggleRow
        label="合併重複觀察"
        detail={`已載入 ${hits.length} 筆，10 分鐘內同類觀察可展開。攔截逐筆顯示。`}
        checked={fold}
        onChange={setFold}
      />
      {!rows.length && <ValueRow label="符合條件" value="沒有紀錄" />}
      {rows.length > 0 && (
        <VirtualRequests
          rows={rows}
          selected={selected}
          open={(id) => {
            if (id.startsWith("group-")) {
              setExpanded((prev) => {
                const next = new Set(prev);
                if (next.has(id)) next.delete(id);
                else next.add(id);
                return next;
              });
              return;
            }
            p.set("event", id);
            go(p.toString());
          }}
          loadMore={pausePaging ? () => {} : list.loadMore}
        />
      )}
      {pausePaging && list.hasMore && list.more === "idle" && (
        <ActionRow label="載入更早的紀錄" onClick={list.loadMore} />
      )}
      <AutoLoadRow
        hasMore={list.hasMore && list.more !== "idle"}
        status={list.more}
        count={list.items.length}
        onLoad={list.loadMore}
        onRetry={list.retryMore}
      />
    </Section>
  );
}
function VirtualRequests({
  rows,
  selected,
  open,
  loadMore,
}: {
  rows: Burst[];
  selected?: string | null;
  open: (id: string) => void;
  loadMore: () => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  const scroll = () =>
    body.current?.closest<HTMLElement>("[data-scroll-memory]") ??
    document.getElementById(SCROLL_ROOT_ID);
  // oxlint-disable-next-line react/incompatible-library
  const virtual = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: rows.length,
    getScrollElement: scroll,
    estimateSize: () => 76,
    getItemKey: (i) => rows[i]!.id,
    overscan: 7,
    scrollMargin: margin,
    useFlushSync: false,
  });
  useLayoutEffect(() => {
    const root = scroll(),
      el = body.current;
    if (!root || !el) return;
    const update = () =>
      setMargin(
        Math.round(
          el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop,
        ),
      );
    update();
    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, []);
  const index = selected ? rows.findIndex((h) => h.id === selected) : -1;
  useLayoutEffect(() => {
    if (index >= 0 && margin) virtual.scrollToIndex(index, { align: "auto" });
  }, [index, margin, virtual]);
  const visible = virtual.getVirtualItems();
  const last = visible.at(-1);
  useEffect(() => {
    if (last && last.index >= rows.length - 4) loadMore();
  }, [last, rows.length, loadMore]);
  return (
    <div ref={body}>
      <div aria-hidden style={{ height: Math.max(0, (visible[0]?.start ?? margin) - margin) }} />
      {visible.map((item) => {
        const h = rows[item.index]!;
        const series = h.repeats;
        return (
          <div
            key={h.id}
            data-index={item.index}
            ref={virtual.measureElement}
            aria-current={selected === h.id ? "true" : undefined}
            className={
              selected === h.id
                ? "border-l-[3px] border-primary bg-primary/10"
                : "border-l-[3px] border-transparent transition-colors hover:bg-muted/70"
            }
          >
            <Row
              icon={h.blocked ? ShieldBan : Eye}
              label={
                describe(h.rules[0]?.name ?? "未知規則") +
                (h.rules.length > 1 ? " +" + (h.rules.length - 1) : "")
              }
              value={
                series
                  ? (rows[item.index + 1]?.id === series[0]?.id ? "收合" : "展開") +
                    " · " +
                    series.length +
                    " 筆"
                  : h.blocked
                    ? "攔截"
                    : "觀察"
              }
              tone={h.blocked ? "bad" : "default"}
              detailLines={2}
              detail={
                series ? (
                  <>
                    <span className="block truncate">
                      {h.method} · {title("site", h.site)}
                    </span>
                    <span className="block truncate tabular-nums">
                      {when(series[series.length - 1]!.time)
                        .split(" ")
                        .at(-1)}{" "}
                      – {when(h.time).split(" ").at(-1)}
                    </span>
                  </>
                ) : (
                  origin(h) +
                  " · " +
                  h.method +
                  " → " +
                  title("site", h.site) +
                  " · " +
                  when(h.time)
                )
              }
              onClick={() => {
                if (h.id !== selected) open(h.id);
              }}
            />
          </div>
        );
      })}

      <div
        aria-hidden
        style={{ height: Math.max(0, virtual.getTotalSize() - (last ? last.end - margin : 0)) }}
      />
    </div>
  );
}
// Fit the panes to the shell's actual scroll area, including tablet bars and safe areas.
function RequestPanes({
  view,
  parent,
  go,
}: {
  view: string;
  parent: string;
  go: (q: string) => void;
}) {
  const frame = useRef<HTMLDivElement>(null);

  const reader = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    reader.current?.scrollTo(0, 0);
  }, [view]);
  useLayoutEffect(() => {
    const root = document.getElementById(SCROLL_ROOT_ID);
    const el = frame.current;
    if (!el || !root) return;
    const resize = () => {
      const padding = parseFloat(getComputedStyle(root.querySelector("main")!).paddingBottom);
      const height =
        root.getBoundingClientRect().bottom -
        el.getBoundingClientRect().top -
        root.scrollTop -
        padding;
      el.style.height = Math.max(0, Math.floor(height)) + "px";
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(root);
    const bar = el.parentElement?.querySelector("header");
    if (bar) observer.observe(bar);
    return () => observer.disconnect();
  }, []);
  return (
    <div
      ref={frame}
      className="grid min-h-0 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] grid-rows-[minmax(0,1fr)] gap-4"
    >
      <Pane aria-label="WAF 事件列表" tone="sidebar" className="border-0">
        <Results query={parent} go={go} selected={new URLSearchParams(view).get("event")} />
      </Pane>
      <Pane bodyRef={reader} aria-label="WAF 請求明細" tone="sidebar">
        <ViewTransition viewKey={view} depth={0}>
          <Results query={view} go={go} />
        </ViewTransition>
      </Pane>
    </div>
  );
}
export function WafEvents({ view, go }: { view: string; go: (q: string) => void }) {
  const wide = useMediaQuery("(min-width: 768px)");
  const [input, setInput] = useState("");
  const p = new URLSearchParams(view);
  const panel = p.get("panel");
  if (!view) return <Summary go={go} />;
  const valid = /^WAF-[A-Z0-9]{5,9}-[A-F0-9]{12}$/.test(input);
  const parent = new URLSearchParams(view);
  parent.delete("event");
  return (
    <>
      {panel === "find" ? (
        <Section caption="事件查驗" footer="依時間和來源比對，可能找到多筆紀錄。">
          <FieldRow id="waf-ref" label="查驗碼">
            <input
              id="waf-ref"
              className={insetControl}
              autoComplete="off"
              spellCheck={false}
              maxLength={26}
              placeholder="WAF-…"
              value={input}
              onChange={(e) => setInput(e.target.value.trim().toUpperCase())}
              onKeyDown={(e) => {
                if (e.key === "Enter" && valid) go("ref=" + input);
              }}
            />
          </FieldRow>
          <ActionRow label="查詢" disabled={!valid} onClick={() => go("ref=" + input)} />
        </Section>
      ) : p.has("event") && wide ? (
        <RequestPanes view={view} parent={parent.toString()} go={go} />
      ) : (
        <Results query={view} go={go} />
      )}
    </>
  );
}
