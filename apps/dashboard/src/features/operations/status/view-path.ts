import { ranges, type Range } from "./client";

const BASE = "/status";

export type StatusTab = "services" | "cluster" | "incidents" | "network" | "waf";
export const statusTabs: readonly { value: StatusTab; label: string; path: string }[] = [
  { value: "services", label: "服務", path: "/status" },
  { value: "network", label: "網路", path: "/status/network" },
  { value: "waf", label: "WAF", path: "/status/waf" },
  { value: "cluster", label: "叢集", path: "/status/cluster" },
  { value: "incidents", label: "事件", path: "/status/incidents" },
];

/** A service's own tabs (docs/CONSOLE-IA.md §3.3). */
export type ServiceTab = "overview" | "latency" | "incidents";
export const serviceTabs: readonly { value: ServiceTab; label: string }[] = [
  { value: "overview", label: "概覽" },
  { value: "latency", label: "回應時間" },
  { value: "incidents", label: "中斷紀錄" },
];

export type StatusView =
  | { name: "tab"; tab: StatusTab; waf?: string }
  | { name: "service"; id: string; range: Range; tab?: ServiceTab };

/** /status[/cluster|/incidents] are the tabs; /status/<id>[/<tab>]?range=7d a service. */
export function parseView(pathname: string, search = window.location.search): StatusView {
  const [segment, sub] = pathname.slice(BASE.length).split("/").filter(Boolean);
  if (!segment) return { name: "tab", tab: "services" };
  if (
    segment === "cluster" ||
    segment === "incidents" ||
    segment === "network" ||
    segment === "waf"
  )
    return segment === "waf" && search
      ? { name: "tab", tab: segment, waf: search.replace(/^\?/, "") }
      : { name: "tab", tab: segment };
  const asked = new URLSearchParams(search).get("range");
  const range = ranges.find((value) => value === asked) ?? "24h";
  const tab = serviceTabs.find((item) => item.value === sub)?.value;
  return {
    name: "service",
    id: decodeURIComponent(segment),
    range,
    ...(tab && tab !== "overview" ? { tab } : {}),
  };
}
export function viewPath(view: StatusView): string {
  if (view.name === "tab")
    return (
      statusTabs.find((tab) => tab.value === view.tab)!.path +
      (view.tab === "waf" && view.waf ? "?" + view.waf : "")
    );
  const tab = view.tab && view.tab !== "overview" ? `/${view.tab}` : "";
  const path = `${BASE}/${encodeURIComponent(view.id)}${tab}`;
  return view.range === "24h" ? path : `${path}?range=${view.range}`;
}

const wafPages: Record<string, string> = {
  policy: "防護政策",
  groups: "規則群組",
  exceptions: "白名單",
  find: "查驗碼查詢",
  list: "全部事件",
  block: "攔截紀錄",
  observe: "觀察紀錄",
  country: "來源國家",
  site: "目標服務",
  rule: "攻擊類型",
};
export function wafPage(query: string) {
  const p = new URLSearchParams(query);
  const group = p.get("group");
  const filter = (["site", "country", "rule"] as const).find((key) => p.has(key));
  const section = group ?? p.get("panel") ?? p.get("action") ?? "";
  const title = p.has("event")
    ? "請求明細"
    : p.has("ref")
      ? "查驗結果"
      : filter
        ? "事件列表"
        : Object.hasOwn(wafPages, section)
          ? wafPages[section]!
          : "事件列表";
  const parent = p.has("event") ? new URLSearchParams(p) : new URLSearchParams();
  parent.delete("event");
  const settings = section === "groups" || section === "exceptions";
  if (!p.has("event")) {
    if (settings) parent.set("panel", "policy");
    else if (filter) parent.set("group", filter);
    else if (p.has("ref")) parent.set("panel", "find");
  }
  const depth = 1 + Number(!!filter || p.has("ref") || settings) + Number(p.has("event"));
  return {
    title,
    parent: parent.toString(),
    depth,
    key: p.has("event") ? "waf/request" : "waf/" + title,
  };
}
