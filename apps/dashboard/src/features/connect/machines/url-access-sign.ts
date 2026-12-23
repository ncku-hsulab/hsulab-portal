import { isObject, type JsonObject } from "@/lib/connect-jcs";
import { getMachine } from "../api/client";
import type { MachineDetail } from "../api/types";
import { isDnsLabel } from "../lib/format";
import type { Names } from "../signing/describe";
import { SigningError, type PolicyChange } from "../signing/document";
import type { MeshGrant } from "../signing/mesh";
import { planAccess, type AccessPlan } from "./access-sign";
import { canSignMesh, readMesh } from "./mesh-read";
import { setIngress } from "./mesh-rules";
import {
  assertSamePort,
  gatewayOfMesh,
  gatewayPorts,
  isUrlPort,
  urlMissing,
  urlServices,
  type UrlStep,
  type UrlTarget,
} from "./url-access";

/*
 * Finishing 「允許使用對外網址」 (url-access.ts says what is missing) as one change to the machine's
 * access (access-sign.ts).
 */

export type UrlPlan = AccessPlan & { service: string; port: number; missing: UrlStep[] };

/** The one change to the machine policy, decided on the draft that is signed. */
function openService(draft: JsonObject, name: string, port: number): PolicyChange {
  const service = (Array.isArray(draft.services) ? draft.services : [])
    .filter(isObject)
    .find((item) => item.name === name);
  if (!service)
    return {
      kind: "add-service",
      service: { name, protocol: "HTTP", port, publicRoute: true },
    };
  if (service.port !== port || service.protocol !== "HTTP")
    throw new SigningError("service_changed", "這個服務剛被改過，請重新選一次。");
  return { kind: "set-public-route", name, value: true };
}

/** The Mesh rules with this port added to the gateway's; every other rule and port stays. */
export const withGatewayPort = (grants: MeshGrant[], port: number) =>
  setIngress(grants, grants, "gateway", [
    ...new Set([...gatewayPorts(grants), port].map((value) => String(value))),
  ]);

/**
 * Reads everything again and prepares what is missing for review, so it also resumes a step that
 * was left halfway.
 */
export async function planUrlAccess(
  target: UrlTarget,
  names: (machine: MachineDetail) => Names,
  { session, signal }: { session?: boolean; signal?: AbortSignal } = {},
): Promise<UrlPlan> {
  const machine = await getMachine(target.machineId, signal);
  assertSamePort(machine, target);
  const mesh = canSignMesh(machine) ? await readMesh(machine, signal) : null;
  const missing = urlMissing(
    machine,
    target,
    mesh ? gatewayOfMesh(mesh) : { joined: false, ports: new Set() },
  );
  const port = urlServices(machine).find((item) => item.name === target.service)?.port;
  const chosen = port ?? target.port;
  if (chosen === undefined || !isUrlPort(chosen) || !isDnsLabel(target.service))
    throw new SigningError("service_missing", "找不到這個服務，請重新選一次。");
  const opens = missing.includes("service") || missing.includes("publicRoute");
  const plan = await planAccess(
    machine,
    {
      ...(opens
        ? { policy: ({ policy }) => [openService(policy, target.service, chosen)] }
        : undefined),
      mesh: ({ mesh: grants }) =>
        missing.includes("gateway") ? withGatewayPort(grants, chosen) : null,
    },
    names,
    { session, signal, mesh: mesh ?? undefined },
  );
  return { ...plan, service: target.service, port: chosen, missing };
}
