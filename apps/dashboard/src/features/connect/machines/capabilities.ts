import type { Capability, MachineDetail } from "../api/types";
import type { ConnectScope, Viewer } from "../connect-page";
import type { MachinePage } from "../views";
import { machineRelation } from "./relation";

/**
 * What the viewer may do on one machine, derived from the server's `capabilities` (Connect
 * PROTOCOL.md 12.1b) and the view they opened it from. This is the only place that decides
 * visibility: tabs, redirects, the admin note and every action ask `can(...)`.
 */
export type Access = {
  /** The server's capability, after the view lens (see `lensCapabilities`). */
  can: (capability: Capability) => boolean;
  /** The caller holds a grant on someone else's machine (a member, not a manager). */
  grantee: boolean;
  /**
   * An administrator manages someone else's personal machine from 管理主控台. Their reductions
   * are administrator actions, so the machine says so.
   */
  administering: boolean;
};

/** What the access decision reads from a machine. */
export type AccessFacts = Pick<
  MachineDetail,
  "kind" | "mine" | "permissions" | "grantId" | "capabilities"
>;

/** The server's capabilities after the workspace lens. Pure, for tests. */
export function lensCapabilities(
  machine: Pick<AccessFacts, "kind" | "mine" | "capabilities">,
  granted: boolean,
  scope: ConnectScope,
): ReadonlySet<Capability> {
  const server = new Set<Capability>(machine.capabilities);
  // A personal machine the viewer does not own, does not sign and holds no grant on is seen only
  // through administration. In 我的工作區 that is not their machine to manage; it shows as a
  // stranger's machine (概覽, the request page). 管理主控台 keeps the administrator's view.
  const strangerInWorkspace =
    scope === "workspace" && machine.kind !== "LAB" && !machine.mine && !server.has("sign");
  if (!strangerInWorkspace) return server;
  return new Set<Capability>(granted ? (["view_all"] as const) : []);
}

/** The viewer's access to a machine, given the view they opened it from. */
export function accessOf(
  machine: AccessFacts,
  viewer: Viewer,
  scope: ConnectScope = "workspace",
): Access {
  const granted = machineRelation(machine) === "shared";
  const caps = lensCapabilities(machine, granted, scope);
  const can = (capability: Capability) => caps.has(capability);
  return {
    can,
    grantee: granted,
    administering:
      scope === "console" &&
      machine.kind !== "LAB" &&
      !machine.mine &&
      viewer.isAdmin &&
      can("reduce") &&
      !can("sign"),
  };
}

/**
 * A page of a machine and what it needs. `requires` is any-of over capabilities (empty: always);
 * `fallback` is where the viewer goes when they lack it, when they hold a grant (a member), or
 * 概覽 when they hold none. `tab` pages are the machine's tabs, in order.
 */
export type PageRule = {
  requires: readonly Capability[];
  fallback?: MachinePage;
  tab?: boolean;
};

export const pageRules: Record<MachinePage, PageRule> = {
  overview: { requires: [], tab: true },
  services: { requires: ["view_all"], tab: true },
  service: { requires: ["view_all"] },
  access: { requires: ["reduce", "approve"], fallback: "overview", tab: true },
  history: { requires: ["reduce"], fallback: "overview" },
  admins: { requires: ["reduce"], fallback: "overview" },
  ssh: { requires: ["view_all"], tab: true },
  confirm: { requires: ["view_all"] },
  people: { requires: ["reduce"], fallback: "ssh" },
  person: { requires: ["reduce"], fallback: "overview" },
  activity: { requires: ["reduce"], fallback: "overview", tab: true },
  settings: { requires: ["reduce"], fallback: "overview", tab: true },
  handover: { requires: ["handover"] },
};

/** Whether the viewer may open `page` at all. */
export function allowed(page: MachinePage, access: Access): boolean {
  const { requires } = pageRules[page];
  return requires.length === 0 || requires.some((capability) => access.can(capability));
}

/**
 * The page to show instead of `page`, or null when the viewer may see it. A viewer with no
 * access at all sees only 概覽, the request-access page.
 */
export function redirectOf(page: MachinePage, access: Access): MachinePage | null {
  if (allowed(page, access)) return null;
  if (!access.can("view_all") && !access.can("reduce"))
    return page === "overview" ? null : "overview";
  return pageRules[page].fallback ?? "overview";
}

/** The machine's tabs the viewer sees, in order. Nobody without access sees a tab. */
export function visibleTabs(access: Access): MachinePage[] {
  if (!access.can("view_all") && !access.can("reduce")) return [];
  return (Object.keys(pageRules) as MachinePage[]).filter(
    (page) => pageRules[page].tab && allowed(page, access),
  );
}
