import { lazy, Suspense, useState, type ReactNode } from "react";
import { Globe2, Server, Shield, ShieldBan, ScanSearch, Eye, ListFilter } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { ActionRow, FieldRow, insetControl, Row, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { requests, explainRule } from "./waf-review";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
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
  "920": "HTTP 格式異常",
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
function Detail({ hits }: { hits: Hit[] }) {
  const hit = hits.find((h) => h.blocked) ?? hits[0];
  if (!hit)
    return (
      <Section>
        <ValueRow label="事件" value="已過期或未找到" />
      </Section>
    );
  const gateway = hit.ip === "10.70.50.254";
  const blocked = hits.some((h) => h.blocked);
  return (
    <>
      <Section
        caption="處理結果"
        footer={
          blocked
            ? "WAF 要求入口拒絕這次請求，沒有封鎖來源 IP。"
            : "規則只做背景分析，無法由此判定服務是否接受請求。"
        }
      >
        <ValueRow
          label="入口判定"
          tone={blocked ? "bad" : "default"}
          value={blocked ? "攔截決策 · 403" : "僅觀察"}
        />
        <ValueRow label="目標服務" value={title("site", hit.site)} />
        {names[hit.site] && hit.site !== "other" && <ValueRow label="主機" value={hit.site} />}
        <ValueRow label="時間" value={when(hit.time)} />
      </Section>
      <Section caption="請求摘要" footer="原始查詢值、憑證與本文未保存。省略號代表隱藏的路徑片段。">
        <p className="break-all px-4 py-3 font-mono text-sm select-text">
          {hit.method} {hit.site === "other" ? "" : hit.site}
          {hit.path}
        </p>
      </Section>
      <Section
        caption="規則判讀"
        footer="命中只表示符合規則。是否取得資料或涉及違法，仍需核對授權、服務回應及實際影響。"
      >
        {hits
          .slice()
          .sort((a, b) => Number(b.blocked) - Number(a.blocked))
          .flatMap((h) =>
            h.rules.map((r, i) => {
              const [reason, check] = explainRule(r.name, hit.site);
              return (
                <div
                  key={h.cursor + "-" + i}
                  className="space-y-2 border-b border-border px-4 py-4 text-sm leading-relaxed last:border-0"
                >
                  <p className="font-medium">
                    {h.blocked ? "攔截" : "觀察"} · {describe(r.name)}
                  </p>
                  <p>{reason}</p>
                  <p className="text-muted-foreground">
                    <strong className="font-medium text-foreground">查證方式　</strong>
                    {check}
                  </p>
                  <p className="break-all font-mono text-xs text-muted-foreground select-text">
                    {r.name}
                  </p>
                  <p className="break-words text-xs text-muted-foreground">
                    命中欄位　
                    {r.zones
                      .map((z) => (zoneNames[z] ? zoneNames[z] + " (" + z + ")" : z))
                      .join("、") || "未提供"}
                  </p>
                </div>
              );
            }),
          )}
      </Section>
      <Section
        caption="連線來源"
        footer={
          gateway
            ? "閘道已改寫來源，無法還原訪客 IP。"
            : "國家依 IP 離線推估，VPN 或代理可能改變結果。"
        }
      >
        <ValueRow label="國家或地區" value={gateway ? "不明" : origin(hit)} />
        <ValueRow
          label={gateway ? "閘道 IP" : hit.country === "private" ? "內網 IP" : "來源 IP"}
          mono
          value={hit.ip}
        />
      </Section>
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
              value={
                state.value.engine === false
                  ? "引擎離線"
                  : state.value.mode === "protect"
                    ? "分級封鎖"
                    : "僅偵測"
              }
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
        footer={"依境外命中類型輪播示意，並非即時流量。內網或無法定位 " + size(unknown) + " 筆。"}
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
  if (event) return <Detail hits={items} />;
  if (dim)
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
  function select(k: string, v: string) {
    const next = new URLSearchParams(p);
    next.set(k, v);
    go(next.toString());
  }
  const rows = requests(items);
  const start = selected
    ? Math.max(0, Math.floor(rows.findIndex((h) => h.id === selected) / 6) * 6)
    : 0;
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
      {selected ? (
        start > 0 && (
          <ActionRow label="前一組" onClick={() => select("event", rows[start - 1]!.id)} />
        )
      ) : (
        <ActionRow label="重新整理" onClick={reload} />
      )}
      {!items.length && <ValueRow label="符合條件" value="沒有紀錄" />}
      {(selected ? rows.slice(start, start + 6) : rows).map((h) => (
        <div
          key={h.id}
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
            value={h.blocked ? "攔截" : "觀察"}
            tone={h.blocked ? "bad" : "default"}
            detailLines={2}
            detail={
              origin(h) + " · " + h.method + " → " + title("site", h.site) + " · " + when(h.time)
            }
            onClick={() => {
              if (h.id !== selected) select("event", h.id);
            }}
          />
        </div>
      ))}
      {selected && rows[start + 6] && (
        <ActionRow label="下一組" onClick={() => select("event", rows[start + 6]!.id)} />
      )}
      {!selected && items.length === 50 && !p.has("ref") && (
        <ActionRow
          label="更早紀錄"
          onClick={() => select("before", String(items.at(-1)!.cursor))}
        />
      )}
    </Section>
  );
}
export function WafEvents({
  policy,
  view,
  go,
}: {
  policy: ReactNode;
  view: string;
  go: (q: string) => void;
}) {
  const [input, setInput] = useState("");
  const p = new URLSearchParams(view);
  const panel = p.get("panel");
  if (!view) return <Summary go={go} />;
  const valid = /^WAF-[A-Z0-9]{5,9}-[A-F0-9]{12}$/.test(input);
  const parent = new URLSearchParams(view);
  parent.delete("event");
  return (
    <>
      {panel === "policy" ? (
        policy
      ) : panel === "find" ? (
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
      ) : (
        <div
          className={
            p.has("event")
              ? "grid min-w-0 items-start gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]"
              : ""
          }
        >
          <div className={p.has("event") ? "hidden min-w-0 md:block" : ""}>
            <Results query={parent.toString()} go={go} selected={p.get("event")} />
          </div>
          {p.has("event") && (
            <ViewTransition viewKey={view} depth={0}>
              <Results query={view} go={go} />
            </ViewTransition>
          )}
        </div>
      )}
    </>
  );
}
