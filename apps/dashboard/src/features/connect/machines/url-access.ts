import { getMachine, getPolicyDraft } from "../api/client";
import { isConnectError } from "../api/request";
import type { MachineDetail } from "../api/types";
import type { NetworkSnapshot } from "../network/model";
import { SigningError } from "../signing/document";
import { openMeshPolicy, type MeshGrant, type MeshPolicy } from "../signing/mesh";
import { effectivePolicy } from "./reductions";

/*
 * 「允許使用對外網址」 for one port of a machine, the only place that knows how. For a URL to reach a
 * service through the relay two signed documents must both allow it: the machine policy (an HTTP
 * service with `publicRoute`) and the Mesh policy (a `gateway` grant with exactly that TCP port).
 * Connect refuses the gateway port until the service is public, so the machine policy is uploaded
 * first. Everything is derived from what Connect returns; nothing is stored here.
 */

/** The service a URL goes to. `port` names a new one; an existing service is found by its name. */
export type UrlTarget = { machineId: string; service: string; port?: number };

/** What the Mesh policy lets the gateway reach. `joined`: the machine has a Mesh policy. */
export type GatewayPorts = { joined: boolean; ports: ReadonlySet<number> };

/** What is still missing, in the order it is done. */
export type UrlStep = "service" | "publicRoute" | "mesh" | "gateway";

const SSH_PORT = 22;

type Services = Pick<MachineDetail, "id" | "policyVersion" | "policy" | "services" | "reductions">;

/** The machine's services a URL can go to, as they stand now (reductions folded in). */
export const urlServices = (machine: Services) =>
  effectivePolicy(machine as MachineDetail).services.filter(
    (service) => service.protocol === "HTTP" && service.port !== SSH_PORT,
  );

/** Whether a port can get a URL: SSH never does. */
export const isUrlPort = (port: number) =>
  Number.isInteger(port) && port >= 1 && port <= 65535 && port !== SSH_PORT;

/** Who may sign both documents: a signer who owns the machine; a lab machine's administrators. */
export const canAllowUrl = (machine: Pick<MachineDetail, "capabilities" | "kind" | "mine">) =>
  machine.capabilities.includes("sign") && (machine.kind === "LAB" || machine.mine);

/**
 * The service a typed port stands for: the HTTP service already on it, or a new one named after
 * the port. A name in use on another port is never taken over.
 */
export function serviceForPort(machine: Services, port: number): { name: string; exists: boolean } {
  const there = urlServices(machine).filter((service) => service.port === port);
  const known = there.find((service) => service.publicRoute) ?? there[0];
  if (known) return { name: known.name, exists: true };
  const taken = new Set(machine.services.map((service) => service.name));
  let name = `web-${port}`;
  for (let next = 2; taken.has(name); next++) name = `web-${port}-${next}`;
  return { name, exists: false };
}

/**
 * A typed port keeps meaning that port: if its service's name has since been given to another one,
 * the person picks again rather than opening a port they never chose.
 */
export function assertSamePort(machine: Services, target: Omit<UrlTarget, "machineId">) {
  const service = urlServices(machine).find((item) => item.name === target.service);
  if (service && target.port !== undefined && service.port !== target.port)
    throw new SigningError("service_changed", "這個服務剛被改過，請重新選一次。");
}

/** What is still missing before a URL to this service works through the relay. Pure. */
export function urlMissing(
  machine: Services,
  target: Omit<UrlTarget, "machineId">,
  gateway: GatewayPorts,
): UrlStep[] {
  const service = urlServices(machine).find((item) => item.name === target.service);
  const port = service?.port ?? target.port;
  return [
    ...(!service ? (["service"] as const) : !service.publicRoute ? (["publicRoute"] as const) : []),
    ...(!gateway.joined ? (["mesh"] as const) : []),
    ...(!gateway.joined || port === undefined || !gateway.ports.has(port)
      ? (["gateway"] as const)
      : []),
  ];
}

/** The ports a set of Mesh rules lets the gateway reach. */
export const gatewayPorts = (grants: readonly MeshGrant[]) => {
  const ports = grants.find((grant) => grant.grantee.type === "gateway")?.ports;
  return ports && ports !== "all" ? ports.map((range) => range.from) : [];
};

/**
 * What a signer knows from the Mesh draft. A first version is only a proposal: nothing in it is
 * allowed yet; and one signed for an earlier identity has to be signed again.
 */
export function gatewayOfDraft(
  policy: Pick<MeshPolicy, "version" | "grants">,
  renewed = false,
): GatewayPorts {
  const joined = policy.version > 1;
  return { joined, ports: new Set(joined && !renewed ? gatewayPorts(policy.grants) : []) };
}

/**
 * What everyone else can know, from the member network. Connect lists a gateway port there only
 * once a route it knows of uses it, so a port without one, or a machine that is not listed, is
 * unknown (null), never "missing".
 */
export function gatewayOfNetwork(
  network: NetworkSnapshot,
  machineId: string,
  attached: boolean,
): GatewayPorts | null {
  const node = network.nodes.find((item) => item.id === machineId);
  if (!node) return null;
  if (node.address === null) return { joined: false, ports: new Set() };
  if (!attached) return null;
  const selectors = new Set(
    network.selectors.filter((item) => item.type === "gateway").map((item) => item.id),
  );
  const ports = network.grants
    .filter((grant) => grant.to === machineId && selectors.has(grant.selector))
    .flatMap((grant) => (grant.ports === "all" ? [] : grant.ports.map((range) => range.from)));
  return { joined: true, ports: new Set(ports) };
}

// ---- reading what is there ----

export type UrlCheck = {
  machine: MachineDetail;
  /** Whether this person may finish it; `missing` is then exact. */
  canSign: boolean;
  missing: UrlStep[];
};

/** The signer's own read of the Mesh policy; null when Connect says this person does not sign it. */
export async function readMesh(machine: MachineDetail, signal?: AbortSignal) {
  if (!canAllowUrl(machine)) return null;
  try {
    const draft = await getPolicyDraft(machine.id, "mesh", signal);
    // Connect hands out a lab machine's draft only to a current administrator.
    const policy = await openMeshPolicy(machine, draft, machine.kind === "LAB");
    return {
      policy,
      gateway: gatewayOfDraft(policy, draft.enrollmentChanged),
      renewed: draft.enrollmentChanged,
    };
  } catch (failure) {
    if (isConnectError(failure) && failure.httpStatus === 403) return null;
    throw failure;
  }
}

/** Whether anything is missing. Someone who may not sign is told only what the policy says. */
export async function checkUrlAccess(target: UrlTarget, signal?: AbortSignal): Promise<UrlCheck> {
  const machine = await getMachine(target.machineId, signal);
  assertSamePort(machine, target);
  const mesh = await readMesh(machine, signal);
  if (mesh) return { machine, canSign: true, missing: urlMissing(machine, target, mesh.gateway) };
  const steps = urlMissing(machine, target, { joined: true, ports: new Set() });
  return { machine, canSign: false, missing: steps.filter((step) => step !== "gateway") };
}

// ---- what a URL that exists looks like ----

/**
 * - `ready`: allowed, or the relay is never used.
 * - `unfinished`: the relay is its only way and is not allowed: it cannot open.
 * - `no-service`: the machine no longer has the HTTP service it points at: it cannot open.
 * - `direct-only`: the relay is not allowed, but the gateway also has a direct address. Whether
 *   that one answers is not known here, so the URL may well work.
 * - `unknown`: Connect has not said (the machine cannot be read, or it has yet to hear of the route).
 */
export type UrlState = "ready" | "unfinished" | "no-service" | "direct-only" | "unknown";

/** The URL certainly does not open: it reads 還差一步. */
export const cannotOpen = (state: UrlState) => state === "unfinished" || state === "no-service";

export type UrlRoute = {
  id: string;
  enabled: boolean;
  machine: {
    machineId: string;
    service: string;
    mode: "AUTO" | "DIRECT" | "TUNNEL";
    directCandidate: string | null;
  } | null;
};

/** Whether the relay is the route's only way (`directRefused`: the gateway dropped the address). */
export const relayOnly = (machine: NonNullable<UrlRoute["machine"]>, directRefused: boolean) =>
  machine.mode === "TUNNEL" || !machine.directCandidate || directRefused;

export function urlState(
  route: UrlRoute,
  machine: MachineDetail | null | undefined,
  network: NetworkSnapshot,
  directRefused = false,
): UrlState {
  if (!route.machine || !route.enabled) return "ready";
  if (!machine) return "unknown";
  const service = urlServices(machine).find((item) => item.name === route.machine!.service);
  // Only a full view lists every service.
  if (!service) return machine.capabilities.includes("view_all") ? "no-service" : "unknown";
  if (!service.publicRoute) return "unfinished";
  const onlyRelay = relayOnly(route.machine, directRefused);
  if (route.machine.mode === "DIRECT" && !onlyRelay) return "ready";
  const attached = service.routes.some((item) => item.routeId === route.id);
  const gateway = gatewayOfNetwork(network, machine.id, attached);
  if (!gateway) return "unknown";
  if (gateway.ports.has(service.port)) return "ready";
  return onlyRelay ? "unfinished" : "direct-only";
}
