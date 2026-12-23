import { ArrowUpRight, Globe, Plus } from "lucide-react";
import type { ReactNode } from "react";
import { ActionRow, NavigationRow } from "@ncku-hsulab/ui/list";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import { ValueText } from "@ncku-hsulab/ui/value-text";
import { AppLaunchLink } from "@/components/app-launch-link";
import { loadAppRoutes, type AppRoute } from "@/features/app-routes/client";
import { directRefused } from "@/features/app-routes/lib/url-state";
import { catalogPath, entryView, markFlow, type CatalogBase } from "@/features/catalog/views";
import { useResource } from "@/hooks/use-resource";
import type { MachineDetail } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { effectivePolicy } from "./reductions";
import { cannotOpen, urlState } from "./url-access";
import { useUrlFacts } from "./use-url-access";

/** One URL of a machine: Portal's route when the person may see it, else what Connect lists. */
export type MachineUrl = {
  host: string;
  service: string;
  port: number | null;
  /** The route behind it, when Portal shows it to this person. */
  route: AppRoute | null;
};

/** The machine's URLs. Portal's come first: a route is there before Connect has heard of it. */
export function machineUrls(
  machine: Pick<MachineDetail, "id" | "services" | "policy" | "reductions" | "policyVersion">,
  routes: readonly AppRoute[],
): MachineUrl[] {
  const services = effectivePolicy(machine as MachineDetail).services;
  const portOf = (name: string) => services.find((item) => item.name === name)?.port ?? null;
  const own = routes.filter((route) => route.machine?.machineId === machine.id);
  const known = new Set(own.map((route) => route.id));
  return [
    ...own.map((route) => ({
      host: route.hostname,
      service: route.machine!.service,
      port: portOf(route.machine!.service),
      route,
    })),
    ...services.flatMap((service) =>
      service.routes
        .filter((route) => !known.has(route.routeId))
        .map((route) => ({
          host: route.host,
          service: service.name,
          port: service.port,
          route: null,
        })),
    ),
  ].sort((a, b) => a.host.localeCompare(b.host));
}

/** Whether this person may attach a URL to the machine (Portal: its owner, or an administrator). */
export const canAttach = (machine: Pick<MachineDetail, "mine">, viewer: Viewer) =>
  machine.mine || viewer.isAdmin;

/** Where the machine's URLs are managed: one's own list, or the console for someone else's. */
const appsBase = (machine: Pick<MachineDetail, "mine">, viewer: Viewer, nav: ConnectNav) =>
  (viewer.isAdmin && (nav.scope === "console" || !machine.mine)
    ? "/admin/apps"
    : "/services/apps") satisfies CatalogBase;

/** 開放成網址 / 建立網址: 新增自架服務 with this machine (and service) picked; closing returns here. */
export function NewUrlRow({
  machine,
  viewer,
  nav,
  service = "",
  label,
}: {
  machine: MachineDetail;
  viewer: Viewer;
  nav: ConnectNav;
  service?: string;
  label: string;
}) {
  const navigate = useNavigate();
  return (
    <ActionRow
      icon={Plus}
      label={label}
      tour="machine-new-url"
      onClick={() => {
        navigate(
          catalogPath(appsBase(machine, viewer, nav), {
            name: "new-kind",
            kind: "route",
            machine: { machineId: machine.id, service },
          }),
        );
        markFlow(1);
      }}
    />
  );
}

/** The machine's URLs as rows: each opens its app, and the arrow opens the site itself. */
export function useMachineUrls(machine: MachineDetail, viewer: Viewer, nav: ConnectNav) {
  const [routes] = useResource(loadAppRoutes, ["admin", "app-routes"], true);
  const overview = routes.status === "ready" ? routes.value : null;
  const facts = useUrlFacts([machine.id]);
  const urls = machineUrls(machine, overview?.routes ?? []);
  const base = appsBase(machine, viewer, nav);
  const row = ({ host, service, port, route }: MachineUrl): ReactNode => {
    const unfinished =
      route &&
      facts &&
      overview &&
      cannotOpen(
        urlState(
          route,
          facts.machines.get(machine.id),
          facts.network,
          directRefused(overview.sync, route.id),
        ),
      );
    const site = `https://${host}`;
    const title = (
      <ValueText truncate="middle" mono reveal={false}>
        {host}
      </ValueText>
    );
    const subtitle = [route?.name, port === null ? service : `${service}（${port}）`]
      .filter(Boolean)
      .join(" · ");
    return (
      <li key={route?.id ?? host} className="flex items-center">
        <div className="min-w-0 flex-1">
          {route ? (
            <NavigationRow
              as="div"
              icon={Globe}
              title={title}
              subtitle={subtitle}
              muted={!route.enabled}
              badges={
                !route.enabled ? (
                  <StatusBadge label="已停用" tone="neutral" />
                ) : unfinished ? (
                  <StatusBadge label="還差一步" tone="warn" />
                ) : undefined
              }
              href={catalogPath(base, entryView(route.applicationId))}
            />
          ) : (
            <NavigationRow
              as="div"
              icon={Globe}
              title={title}
              subtitle={subtitle}
              href={site}
              external
            />
          )}
        </div>
        {route && (
          <AppLaunchLink
            href={site}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`開啟 ${host}`}
            title="開啟"
            className="mr-2 grid size-11 shrink-0 place-items-center rounded-full text-link transition-colors hover:bg-muted focus-visible:bg-muted focus-inset"
          >
            <ArrowUpRight className="size-4" aria-hidden />
          </AppLaunchLink>
        )}
      </li>
    );
  };
  return { urls, row, facts };
}
