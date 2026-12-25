import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as portal from "../src/api/client";
import * as api from "../src/features/connect/api/client";
import type { MachineDetail } from "../src/features/connect/api/types";
import { machineUrls } from "../src/features/connect/machines/urls";
import {
  checkUrlAccess,
  gatewayOfMesh,
  gatewayOfNetwork,
  serviceForPort,
  urlMissing,
  urlState,
  type UrlRoute,
} from "../src/features/connect/machines/url-access";
import {
  BrowserRefused,
  chooseOwnerMachines,
  passkeyPrompts,
  signAccess,
  type AccessSigningIO,
  type Signed,
} from "../src/features/connect/machines/access-sign";
import { canSignMesh } from "../src/features/connect/machines/mesh-read";
import { planUrlAccess, type UrlPlan } from "../src/features/connect/machines/url-access-sign";
import { newGrant, setIngress } from "../src/features/connect/machines/mesh-rules";
import { namesFor } from "../src/features/connect/machines/names";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import { ConnectError } from "../src/features/connect/api/request";
import { CeremonyCancelled } from "../src/features/connect/signing/ceremony";
import { signingInput } from "../src/features/connect/signing/document";
import type { MeshGrant } from "../src/features/connect/signing/mesh";
import * as meshSign from "../src/features/connect/signing/mesh-sign";
import * as signer from "../src/features/connect/session/signer";
import type { AppRoute } from "../src/features/app-routes/client";
import { catalogPath, parseCatalogView } from "../src/features/catalog/views";

const id = "11437d6c-ef3c-4b66-930a-d3f2146200a9";
const owner = "65066148-cddc-4335-9fbc-88b2a6b17e06";
const key = "sha256:" + "a".repeat(64);
const prevHash = "A".repeat(43);

type Service = MachineDetail["services"][number];
const service = (name: string, port: number, more: Partial<Service> = {}): Service => ({
  name,
  port,
  protocol: "HTTP",
  publicRoute: false,
  routes: [],
  users: 0,
  mounted: null,
  ...more,
});
const machine = (services: Service[], more: Partial<MachineDetail> = {}) =>
  ({
    id,
    name: "gpu1",
    kind: "PERSONAL",
    mine: true,
    online: true,
    ownerUserId: owner,
    machineKeyId: key,
    policyVersion: 4,
    daemonVersion: "0.9.3",
    capabilities: ["view_all", "reduce", "sign"],
    grants: [],
    policy: null,
    reductions: [],
    services,
    ...more,
  }) as unknown as MachineDetail;
const unpublish = (target: string) =>
  [{ id: "r1", kind: "unpublish_route", target }] as MachineDetail["reductions"];
const allowed = (...ports: number[]) => ({ joined: true, ports: new Set(ports) });
const notJoined = { joined: false, ports: new Set<number>() };

describe("what is missing", () => {
  test("each half on its own, in the order it is done", () => {
    const target = { service: "web", port: 8080 };
    expect(urlMissing(machine([]), target, notJoined)).toEqual(["service", "mesh", "gateway"]);
    expect(urlMissing(machine([service("web", 8080)]), target, allowed(8080))).toEqual([
      "publicRoute",
    ]);
    const open = machine([service("web", 8080, { publicRoute: true })]);
    expect(urlMissing(open, target, allowed(9000))).toEqual(["gateway"]);
    expect(urlMissing(open, target, notJoined)).toEqual(["mesh", "gateway"]);
    expect(urlMissing(open, target, allowed(9000, 8080))).toEqual([]);
    // The service's own port counts, not a stale one.
    expect(urlMissing(open, { service: "web", port: 1 }, allowed(8080))).toEqual([]);
  });

  test("an unsigned stop counts: the stored publicRoute is not what is in effect", () => {
    const stopped = machine([service("web", 8080, { publicRoute: true })], {
      reductions: unpublish("web"),
    });
    expect(urlMissing(stopped, { service: "web" }, allowed(8080))).toEqual(["publicRoute"]);
  });

  test("a first Mesh draft and one for an older identity allow nothing yet", () => {
    const grants = setIngress([], [], "gateway", ["8080"]);
    expect(gatewayOfMesh({ joined: false, renewed: false, grants })).toEqual(notJoined);
    expect(gatewayOfMesh({ joined: true, renewed: false, grants })).toEqual(allowed(8080));
    expect(gatewayOfMesh({ joined: true, renewed: true, grants })).toEqual(allowed());
  });

  test("only who may sign both documents is asked", () => {
    const base = { capabilities: ["sign"], kind: "PERSONAL", mine: true } as const;
    expect(canSignMesh({ ...base, capabilities: [...base.capabilities] })).toBe(true);
    expect(canSignMesh({ ...base, capabilities: ["reduce"] })).toBe(false);
    expect(canSignMesh({ ...base, capabilities: ["sign"], mine: false })).toBe(false);
    expect(canSignMesh({ capabilities: ["sign"], kind: "LAB", mine: false })).toBe(true);
  });
});

describe("a typed port", () => {
  test("uses the HTTP service already on it, else a new name that takes over nothing", () => {
    const there = machine([
      service("jupyter", 8888),
      service("alias", 8888, { publicRoute: true }),
      service("db", 5432, { protocol: "TCP" }),
      service("web-3000", 3001),
    ]);
    expect(serviceForPort(there, 8888)).toEqual({ name: "alias", exists: true });
    expect(serviceForPort(there, 8080)).toEqual({ name: "web-8080", exists: false });
    expect(serviceForPort(there, 5432)).toEqual({ name: "web-5432", exists: false });
    expect(serviceForPort(there, 3000)).toEqual({ name: "web-3000-2", exists: false });
  });
});

const route = (patch: Partial<NonNullable<UrlRoute["machine"]>> = {}): UrlRoute => ({
  id: "route",
  enabled: true,
  machine: { machineId: id, service: "web", mode: "AUTO", directCandidate: null, ...patch },
});
const network = (address: string | null, ports: number[]): NetworkSnapshot => ({
  nodes: [{ id, owner: "", name: "gpu1", kind: "PERSONAL", online: true, address, canOpen: true }],
  selectors: [{ id: "g", type: "gateway", label: "網址閘道", members: ["gateway"] }],
  grants: ports.length
    ? [
        {
          to: id,
          selector: "g",
          ssh: false,
          ports: ports.map((port) => ({ proto: "TCP" as const, from: port, to: port })),
        },
      ]
    : [],
});

describe("a URL that exists", () => {
  const attached = machine([
    service("web", 8080, { publicRoute: true, routes: [{ routeId: "route", host: "a.test" }] }),
  ]);
  test("says unfinished only when the relay is the only way and is not allowed", () => {
    expect(urlState(route(), attached, network("10.77.0.9", [8080]))).toBe("ready");
    expect(urlState(route(), attached, network("10.77.0.9", [9000]))).toBe("unfinished");
    expect(urlState(route(), attached, network(null, []))).toBe("unfinished");
    const direct = { directCandidate: "10.70.0.9:8080" };
    expect(urlState(route(direct), attached, network(null, []))).toBe("direct-only");
    expect(urlState(route(direct), attached, network(null, []), true)).toBe("unfinished");
    expect(urlState(route({ ...direct, mode: "TUNNEL" }), attached, network(null, []))).toBe(
      "unfinished",
    );
    expect(urlState(route({ ...direct, mode: "DIRECT" }), attached, network(null, []))).toBe(
      "ready",
    );
    expect(urlState({ ...route(), enabled: false }, attached, network(null, []))).toBe("ready");
  });

  test("does not guess: a route Connect has yet to list, or an unreadable machine, is unknown", () => {
    // Connect names a gateway port only while a route it knows uses it.
    const fresh = machine([service("web", 8080, { publicRoute: true })]);
    expect(urlState(route(), fresh, network("10.77.0.9", []))).toBe("unknown");
    expect(urlState(route(), null, network(null, []))).toBe("unknown");
    const partial = machine([], { capabilities: [] });
    expect(urlState(route(), partial, network(null, []))).toBe("unknown");
    expect(gatewayOfNetwork({ ...network(null, []), nodes: [] }, id, true)).toBeNull();
  });

  test("a service the machine no longer has cannot open, whatever its path", () => {
    const direct = { directCandidate: "10.70.0.9:8080" };
    expect(urlState(route(), machine([]), network("10.77.0.9", []))).toBe("no-service");
    expect(urlState(route(direct), machine([]), network("10.77.0.9", []))).toBe("no-service");
    const removed = machine([service("web", 8080, { publicRoute: true })], {
      reductions: [
        { id: "r", kind: "remove_service", target: "web" },
      ] as MachineDetail["reductions"],
    });
    expect(urlState(route(), removed, network("10.77.0.9", [8080]))).toBe("no-service");
  });

  test("a stopped service cannot open, whatever the Mesh policy says", () => {
    const stopped = { ...attached, reductions: unpublish("web") };
    expect(urlState(route(), stopped, network("10.77.0.9", [8080]))).toBe("unfinished");
  });

  test("the machine lists Portal's routes once, and Connect's others by address", () => {
    const listed = machine([
      service("web", 8080, {
        routes: [
          { routeId: "route", host: "old.test" },
          { routeId: "other", host: "b.test" },
        ],
      }),
    ]);
    const mine = { ...route(), hostname: "a.test", name: "A" } as unknown as AppRoute;
    const elsewhere = {
      ...route({ machineId: "x" }),
      id: "x",
      hostname: "x.test",
    } as unknown as AppRoute;
    expect(
      machineUrls(listed, [mine, elsewhere]).map(({ host, port, route }) => [
        host,
        port,
        route?.id,
      ]),
    ).toEqual([
      ["a.test", 8080, "route"],
      ["b.test", 8080, undefined],
    ]);
  });
});

// ---- both documents, against a stand-in Connect ----

const envelope = { type: "webauthn" as const, keyId: key } as never;
/** Connect's state, as uploads change it. */
let state: {
  services: Service[];
  reductions: MachineDetail["reductions"];
  mesh: MeshGrant[] | null;
};
let calls: string[];

/** Connect leaves out of the next draft the gateway ports whose service is not public now. */
const narrowed = (services: { port: number; publicRoute: boolean }[]) =>
  state.mesh?.flatMap((grant) => {
    if (grant.grantee.type !== "gateway" || grant.ports === "all") return [grant];
    const ports = grant.ports.filter((range) =>
      services.some((item) => item.publicRoute && item.port === range.from),
    );
    return ports.length ? [{ ...grant, ports }] : [];
  });

async function draftOf(format?: string) {
  const mesh = format === "mesh";
  const services = state.services.map(({ name, protocol, port, publicRoute }) => ({
    name,
    protocol,
    port,
    publicRoute: publicRoute && !state.reductions.some((item) => item.target === name),
  }));
  const version = mesh ? (state.mesh ? 2 : 1) : 5;
  const first = mesh && !state.mesh;
  const document = mesh
    ? {
        type: "hsulab.machine-policy/2",
        machine: id,
        version,
        ...(first ? {} : { prevHash }),
        enrollment: { owner, kind: "PERSONAL", name: "gpu1", keyId: key },
        grants: narrowed(services) ?? [
          ownerGrant,
          // What Connect proposes: the ports that are public already.
          ...setIngress(
            [],
            [],
            "gateway",
            services.filter((item) => item.publicRoute).map((item) => String(item.port)),
          ),
        ],
      }
    : {
        type: "hsulab.machine-policy/1",
        machineId: id,
        version,
        prevHash,
        services,
        grants: [],
        ssh: { enabled: false },
        adminsAllowed: {},
        issuedAt: "2026-12-24T00:00:00Z",
      };
  return {
    machineId: id,
    version,
    prevHash: first ? "" : prevHash,
    enrollmentChanged: false,
    signerRevoked: false,
    address: null,
    chains: [{ links: [] }],
    ...(await signingInput(document as never)),
  };
}
const ownerGrant = newGrant({ type: "owner-machines" });

beforeEach(() => {
  calls = [];
  spyOn(api, "getMachine").mockImplementation(async () =>
    machine(state.services, { reductions: state.reductions }),
  );
  spyOn(api, "getPolicyDraft").mockImplementation((_id, format) => draftOf(format) as never);
  spyOn(api, "listDeviceKeys").mockResolvedValue([]);
  spyOn(portal, "getPasskeys").mockResolvedValue([]);
  spyOn(meshSign, "meshSigners").mockResolvedValue({ passkeys: [], chains: [{}], userId: owner });
  spyOn(signer, "usableSession").mockResolvedValue(null);
});
afterEach(() => mock.restore());

const target = { machineId: id, service: "web-8888", port: 8888 };
/** Uploads change `state` as Connect would; `cancel` names the prompts the person dismisses. */
const io = (cancel: number[] = [], fail?: "policy" | "mesh"): AccessSigningIO => {
  let prompt = 0;
  return {
    passkey: () => {
      calls.push("passkey");
      return cancel.includes(++prompt)
        ? Promise.reject(new CeremonyCancelled())
        : Promise.resolve(envelope);
    },
    browser: async () => {
      calls.push("browser");
      return { payload: "p", signatures: [envelope] };
    },
    uploadPolicy: async () => {
      calls.push("policy");
      if (fail === "policy") throw new ConnectError("", 409, "policy_version_conflict");
      state.services = state.services.some((item) => item.name === target.service)
        ? state.services.map((item) =>
            item.name === target.service ? { ...item, publicRoute: true } : item,
          )
        : [...state.services, service(target.service, 8888, { publicRoute: true })];
      state.reductions = [];
    },
    uploadMesh: async (_id, _version, review) => {
      calls.push("mesh");
      if (fail === "mesh") throw new ConnectError("", 409, "mesh_head_changed");
      state.mesh = review.grants;
    },
  };
};
const plan = () => planUrlAccess(target, namesFor);
const portsOf = (value: UrlPlan) =>
  value.mesh?.grants.find((grant) => grant.grantee.type === "gateway")?.ports;
const tcp = (...ports: number[]) => ports.map((port) => ({ proto: "TCP", from: port, to: port }));
/** This browser's key signs the machine policy. */
const bySession = (value: UrlPlan): UrlPlan => ({
  ...value,
  policy: value.policy && { ...value.policy, session: {} as never },
});

describe("finishing it", () => {
  test("nothing missing: nothing to review, sign or send", async () => {
    state = {
      services: [service("web-8888", 8888, { publicRoute: true })],
      reductions: [],
      mesh: setIngress([], [], "gateway", ["8888"]),
    };
    expect((await checkUrlAccess(target)).missing).toEqual([]);
    const ready = await plan();
    expect(ready).toMatchObject({ missing: [], policy: null, mesh: null });
    expect(passkeyPrompts(ready)).toBe(0);
  });

  test("the first Mesh version is reviewed whole, with the ports already public", async () => {
    state = {
      services: [service("app", 3000, { publicRoute: true })],
      reductions: [],
      mesh: null,
    };
    const first = await plan();
    expect(first.missing).toEqual(["service", "mesh", "gateway"]);
    expect(first.policy?.prepared.review.sentence[0]?.text).toContain("web-8888");
    expect(portsOf(first)).toEqual(tcp(3000, 8888) as never);
    expect(first.mesh?.prepared.grants).toEqual(first.mesh!.grants);
    expect(first.mesh?.grants[0]).toEqual(ownerGrant);
    // 「我的其他機器」 is the person's choice; the gateway's ports are untouched by it.
    const alone = await chooseOwnerMachines(first, false);
    expect(alone.mesh?.prepared.grants.map((grant) => grant.grantee.type)).toEqual(["gateway"]);
    expect(portsOf(alone)).toEqual(tcp(3000, 8888) as never);
    const back = await chooseOwnerMachines(alone, true);
    expect(back.mesh?.prepared.grants).toEqual(first.mesh!.grants);
  });

  test("every rule and gateway port of an existing Mesh policy stays", async () => {
    const group = newGrant({ type: "group", id: owner });
    const terminal = setIngress([], [], "web-terminal", ["alice"])[0]!;
    const gateway = setIngress([], [], "gateway", ["3000", "9000"])[0]!;
    state = {
      services: [
        service("web-8888", 8888, { publicRoute: true }),
        service("a", 3000, { publicRoute: true }),
        service("b", 9000, { publicRoute: true }),
      ],
      reductions: [],
      mesh: [group, gateway, terminal],
    };
    const next = await plan();
    expect(next.missing).toEqual(["gateway"]);
    expect(next.policy).toBeNull();
    expect(next.mesh?.grants).toHaveLength(3);
    expect(next.mesh?.grants).toContainEqual(group);
    expect(next.mesh?.grants).toContainEqual(terminal);
    expect(next.mesh?.grants).toContainEqual({ ...gateway, ports: tcp(3000, 9000, 8888) as never });
    // The choice belongs to a first version only.
    expect(await chooseOwnerMachines(next, false)).toBe(next);
  });

  test("a stopped URL is opened again by signing the service", async () => {
    state = {
      services: [service("web-8888", 8888, { publicRoute: true })],
      reductions: unpublish("web-8888"),
      mesh: setIngress([], [], "gateway", ["8888"]),
    };
    const next = await plan();
    // Connect's draft drops the stopped port, so the gateway's rule is reviewed again too.
    expect(next.missing).toEqual(["publicRoute", "gateway"]);
    expect(await signAccess(bySession(next), {}, io())).toBe("done");
    expect(calls).toEqual(["passkey", "browser", "policy", "mesh"]);
    expect((await checkUrlAccess(target)).missing).toEqual([]);
  });

  test("this browser and one Passkey: the prompt starts inside the click, the policy goes first", async () => {
    state = { services: [], reductions: [], mesh: null };
    const both = bySession(await plan());
    expect(passkeyPrompts(both)).toBe(1);
    const pressed = signAccess(both, {}, io());
    expect(calls).toEqual(["passkey"]);
    expect(await pressed).toBe("done");
    expect(calls).toEqual(["passkey", "browser", "policy", "mesh"]);
    expect((await checkUrlAccess(target)).missing).toEqual([]);
  });

  test("a cancelled second signature sends nothing, and the next press asks only for it", async () => {
    state = { services: [], reductions: [], mesh: null };
    const both = await plan();
    expect(passkeyPrompts(both)).toBe(2);
    const signed: Signed = {};
    const steps = io([2]);
    expect(await signAccess(both, signed, steps)).toBe("more");
    await expect(signAccess(both, signed, steps)).rejects.toBeInstanceOf(CeremonyCancelled);
    expect(calls).toEqual(["passkey", "passkey"]);
    expect(state).toEqual({ services: [], reductions: [], mesh: null });
    expect(await signAccess(both, signed, steps)).toBe("done");
    expect(calls).toEqual(["passkey", "passkey", "passkey", "policy", "mesh"]);
  });

  test("a conflict on the second document leaves only that one to review", async () => {
    state = {
      services: [service("app", 3000, { publicRoute: true })],
      reductions: [],
      mesh: setIngress([], [], "gateway", ["3000"]),
    };
    const both = bySession(await plan());
    expect(both.missing).toEqual(["service", "gateway"]);
    await expect(signAccess(both, {}, io([], "mesh"))).rejects.toMatchObject({
      httpStatus: 409,
    });
    const rest = await plan();
    expect(rest.missing).toEqual(["gateway"]);
    expect(rest.policy).toBeNull();
    expect(portsOf(rest)).toEqual(tcp(3000, 8888) as never);
  });

  test("a refused machine policy never sends the Mesh one", async () => {
    state = { services: [], reductions: [], mesh: null };
    const both = bySession(await plan());
    await expect(signAccess(both, {}, io([], "policy"))).rejects.toMatchObject({
      httpStatus: 409,
    });
    expect(calls).toEqual(["passkey", "browser", "policy"]);
    const refused = { ...io(), browser: () => Promise.reject(new BrowserRefused()) };
    calls = [];
    await expect(signAccess(both, {}, refused)).rejects.toBeInstanceOf(BrowserRefused);
    expect(calls).toEqual(["passkey"]);
  });

  test("a service that changed under the same name is not opened", async () => {
    state = {
      services: [service("web-8888", 8888, { protocol: "TCP" })],
      reductions: [],
      mesh: null,
    };
    await expect(plan()).rejects.toMatchObject({ code: "service_changed" });
  });

  test("a typed port whose name went to another port meanwhile opens neither", async () => {
    state = {
      services: [service("web-8888", 9000, { publicRoute: true })],
      reductions: [],
      mesh: setIngress([], [], "gateway", ["9000"]),
    };
    await expect(checkUrlAccess(target)).rejects.toMatchObject({ code: "service_changed" });
    await expect(plan()).rejects.toMatchObject({ code: "service_changed" });
  });
});

test("開放成網址 keeps the machine in the URL, and ignores anything that is not one", () => {
  const view = {
    name: "new-kind",
    kind: "route",
    machine: { machineId: id, service: "web" },
  } as const;
  const [path, search] = catalogPath("/services/apps", view).split("?");
  expect(path).toBe("/services/apps/new/route");
  expect(parseCatalogView("/services/apps", path!, `?${search}`)).toEqual(view);
  const parse = (query: string) => parseCatalogView("/services/apps", path!, query);
  expect(parse("")).toEqual({ name: "new-kind", kind: "route" });
  expect(parse("?machine=../x&service=web")).toEqual({ name: "new-kind", kind: "route" });
  expect(parse(`?machine=${id}&service=A%20b`)).toEqual({
    ...view,
    machine: { machineId: id, service: "" },
  });
  expect(parseCatalogView("/services/apps", "/services/apps/new/sso", `?${search}`)).toEqual({
    name: "new-kind",
    kind: "sso",
  });
});
