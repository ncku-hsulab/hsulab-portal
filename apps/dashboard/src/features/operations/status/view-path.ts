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
  | { name: "tab"; tab: StatusTab }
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
    return { name: "tab", tab: segment };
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
  if (view.name === "tab") return statusTabs.find((tab) => tab.value === view.tab)!.path;
  const tab = view.tab && view.tab !== "overview" ? `/${view.tab}` : "";
  const path = `${BASE}/${encodeURIComponent(view.id)}${tab}`;
  return view.range === "24h" ? path : `${path}?range=${view.range}`;
}
