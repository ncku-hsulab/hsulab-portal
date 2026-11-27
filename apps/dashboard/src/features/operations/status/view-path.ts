import { ranges, type Range } from "./client";

const BASE = "/admin/status";

export type StatusTab = "services" | "cluster" | "incidents";
export const statusTabs: readonly { value: StatusTab; label: string; path: string }[] = [
  { value: "services", label: "服務", path: "/admin/status" },
  { value: "cluster", label: "叢集", path: "/admin/status/cluster" },
  { value: "incidents", label: "事件", path: "/admin/status/incidents" },
];

export type StatusView =
  | { name: "tab"; tab: StatusTab }
  | { name: "service"; id: string; range: Range };

/** /admin/status[/cluster|/incidents] are the tabs; /admin/status/<id>?range=7d a service. */
export function parseView(pathname: string, search = window.location.search): StatusView {
  const segment = pathname.slice(BASE.length).split("/").filter(Boolean)[0];
  if (!segment) return { name: "tab", tab: "services" };
  if (segment === "cluster" || segment === "incidents") return { name: "tab", tab: segment };
  const asked = new URLSearchParams(search).get("range");
  const range = ranges.find((value) => value === asked) ?? "24h";
  return { name: "service", id: decodeURIComponent(segment), range };
}
export function viewPath(view: StatusView): string {
  if (view.name === "tab") return statusTabs.find((tab) => tab.value === view.tab)!.path;
  const path = `${BASE}/${encodeURIComponent(view.id)}`;
  return view.range === "24h" ? path : `${path}?range=${view.range}`;
}
