import { expect, test } from "bun:test";
import type { Machine, MachineDetail } from "../src/features/connect/api/types";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import { declare, newService, nextType } from "../src/features/connect/services/declare";
import { serviceAction, serviceView } from "../src/features/connect/services/service-row";
import {
  copyAddress,
  deviceOf,
  portText,
  serviceAddress,
  serviceDetail,
  serviceType,
  serviceTypes,
  typeOf,
} from "../src/features/connect/services/types";
import {
  filterUsable,
  machinesToRead,
  serviceLabels,
  serviceQueryDefaults,
  usableMachines,
} from "../src/features/connect/services/usable";

const tcp = (from: number, to = from) => ({ proto: "TCP" as const, from, to });

test("a service is what its protocol and port say, with the keys hsulab-cli has", () => {
  expect(serviceTypes.map((type) => type.key)).toEqual([
    "ssh",
    "smb",
    "http",
    "rdp",
    "vnc",
    "postgres",
    "mysql",
    "rtmp",
    "rtsp",
    "other",
  ]);
  const key = (protocol: "TCP" | "UDP" | "HTTP", port: number) => typeOf({ protocol, port }).key;
  for (const type of serviceTypes)
    if (type.port !== null && type.protocol === "TCP") expect(key("TCP", type.port)).toBe(type.key);
  expect(key("HTTP", 5432)).toBe("http");
  expect(key("UDP", 445)).toBe("other");
  expect(key("TCP", 80)).toBe("other");
});

test("ports read as what they are, with the number only as a detail", () => {
  expect(portText([tcp(445)])).toBe("SMB");
  expect(portText([tcp(445), tcp(9000), tcp(9000, 9010), { proto: "UDP", from: 53, to: 53 }])).toBe(
    "SMB、TCP 9000、TCP 9000–9010、UDP 53",
  );
  // A range that only contains 445 is not SMB.
  expect(portText([tcp(440, 450)])).toBe("TCP 440–450");
  expect(portText([])).toBe("只看狀態");
  expect(serviceDetail({ protocol: "TCP", port: 445 })).toBe("SMB · TCP 445");
  expect(serviceDetail({ protocol: "TCP", port: 9000 })).toBe("TCP 9000");
});

test("an address has its port only when it is not the type's own", () => {
  const smb = serviceType("smb");
  expect(serviceAddress(smb, "nas.hsulab.internal", 445)).toBe("nas.hsulab.internal");
  expect(serviceAddress(smb, "nas.hsulab.internal", 4450)).toBe("nas.hsulab.internal:4450");
  expect(copyAddress(serviceType("rtmp"), "pc.hsulab.internal", 1935)).toBe(
    "rtmp://pc.hsulab.internal",
  );
  expect(copyAddress(serviceType("http"), "pc.hsulab.internal", 8888)).toBe(
    "http://pc.hsulab.internal:8888",
  );
  expect(copyAddress(smb, "nas", 445)).toBe("nas");
  expect(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)")).toBe("apple");
  expect(deviceOf("Mozilla/5.0 (Windows NT 10.0; Win64; x64)")).toBe("windows");
  expect(deviceOf("Mozilla/5.0 (X11; Linux x86_64)")).toBe("other");
});

test("a new service gets a name nobody has, and one port is one service", () => {
  const existing = [{ name: "smb", protocol: "TCP" as const, port: 4450 }];
  const entry = (more: object) => ({ ...newService("smb"), ...more });
  const [first, second] = declare([entry({}), entry({ port: "4451" })], existing);
  expect(first).toEqual({ name: "smb-2", protocol: "TCP", port: 445 });
  expect(second).toMatchObject({ name: "smb-3" });
  expect(declare([entry({ type: "http", port: "8888" })], [])).toEqual([
    { name: "web", protocol: "HTTP", port: 8888 },
  ]);
  expect(declare([entry({ type: "other", port: "5000", proto: "UDP" })], [])).toEqual([
    { name: "udp-5000", protocol: "UDP", port: 5000 },
  ]);
  const problem = (more: object) => declare([entry(more)], existing)[0];
  expect(problem({ port: "" })).toEqual({ problem: "" });
  expect(problem({ port: "4450" })).toEqual({ problem: "smb 已使用這個連接埠。" });
  for (const bad of [{ port: "22" }, { port: "70000" }, { name: "-x" }, { name: "smb" }])
    expect(problem(bad)).toHaveProperty("problem");
  expect(nextType([])).toBe("smb");
  expect(nextType([{ port: 445 }, { port: 80 }])).toBe("rdp");
});

// ---- what I can use ----

const machine = (id: string, more: Partial<Machine> = {}) =>
  ({
    id,
    name: id,
    kind: "PERSONAL",
    mine: false,
    permissions: [],
    os: null,
    hostname: null,
    online: true,
    lastOnlineAt: null,
    ...more,
  }) as Machine;
const detail = (of: Machine, services: object[], more: object = {}) =>
  ({
    ...of,
    services: services.map((service) => ({ publicRoute: false, routes: [], ...service })),
    grants: [],
    reductions: [],
    policyVersion: 1,
    sshLogin: null,
    policy: {
      ssh: { enabled: true, portalCert: true, accountMap: [], sharedServer: { enabled: false } },
      adminsAllowed: { tunnel: false, sshAccounts: [] },
      signers: [],
    },
    ...more,
  }) as unknown as MachineDetail;
const node = (id: string, more: object = {}) => ({
  id,
  name: id,
  kind: "PERSONAL" as const,
  address: "10.77.1.5",
  online: true,
  owner: "chen",
  canOpen: true,
  ...more,
});
const laptop = machine("laptop", { mine: true });
const desk = machine("desk", { mine: true });
const nas = machine("nas", { kind: "LAB", permissions: ["VIEW"] });
const gpu = machine("gpu", { kind: "LAB", permissions: ["VIEW", "SSH"] });
const idle = machine("idle", { kind: "LAB", permissions: ["VIEW"] });
const strange = machine("strange", { kind: "LAB" });
const machines = [laptop, desk, nas, gpu, idle, strange];
const network: NetworkSnapshot = {
  nodes: [
    ...["laptop", "desk", "nas", "gpu", "idle"].map((id) => node(id)),
    node("friend", { canOpen: false }),
    node("strange", { canOpen: false }),
  ],
  selectors: [
    { id: "own", type: "owner-machines", label: "同帳號", members: ["laptop", "desk"] },
    { id: "role", type: "role", label: "成員", members: ["laptop", "desk"], mine: true },
    { id: "me", type: "user", label: "lin", members: ["laptop"] },
    { id: "you", type: "user", label: "chen", members: ["friend"] },
    { id: "term", type: "web-terminal", label: "", members: ["web-terminal"] },
  ],
  grants: [
    { to: "desk", selector: "own", ports: "all", ssh: false },
    { to: "nas", selector: "role", ports: [tcp(445)], ssh: false },
    { to: "nas", selector: "you", ports: [tcp(9999)], ssh: false },
    { to: "gpu", selector: "term", ports: [tcp(22)], ssh: true },
    { to: "gpu", selector: "me", ports: [tcp(8888), tcp(22)], ssh: true },
    { to: "friend", selector: "me", ports: [tcp(445), tcp(9000, 9010), tcp(22)], ssh: false },
  ],
};
const details = new Map(
  [
    detail(desk, [
      { name: "obs", protocol: "TCP", port: 1935 },
      { name: "sshd", protocol: "TCP", port: 22 },
    ]),
    detail(nas, [
      { name: "files", protocol: "TCP", port: 445 },
      { name: "admin", protocol: "HTTP", port: 5000 },
    ]),
    detail(
      gpu,
      [{ name: "jupyter", protocol: "HTTP", port: 8888, routes: [{ host: "j.hsulab.net" }] }],
      { sshLogin: { accounts: ["lin"], sameNameDefault: false } },
    ),
  ].map((item) => [item.id, item]),
);
const all = usableMachines(machines, network, details);
const of = (id: string) => all.find((item) => item.id === id)!;
const keys = (id: string) => of(id).services.map((service) => service.key);

test("every service I can use, on my machines and shared ones, and nothing that is not open", () => {
  expect(all.map((item) => item.id)).toEqual(["desk", "laptop", "friend", "gpu", "idle", "nas"]);
  expect(keys("desk")).toEqual(["obs"]);
  // The machine also has 「admin」, and someone else 9999: neither is open to me.
  expect(keys("nas")).toEqual(["files"]);
  expect(of("nas").services[0]).toMatchObject({ name: "files", sources: ["角色 · 成員"] });
  expect(keys("gpu")).toEqual(["ssh", "jupyter"]);
  expect(of("gpu").services[1]!.url).toBe("https://j.hsulab.net");
  expect(keys("idle")).toEqual([]);
});

test("ports nobody named are listed by their number, and port 22 alone is no login", () => {
  expect(of("friend").services.map((service) => [service.name, service.ports])).toEqual([
    ["SMB", "TCP 445"],
    ["TCP 9000–9010", "TCP 9000–9010"],
    ["SSH", "TCP 22"],
  ]);
  expect(of("friend").services[2]!.closed).toBe(true);
  expect(serviceLabels(of("friend").services)).toEqual(["SMB", "TCP 9000–9010"]);
});

test("which of my computers reach a machine, never the machine itself", () => {
  expect(of("nas").from).toEqual(["laptop", "desk"]);
  expect(of("gpu").from).toEqual(["laptop"]);
  expect(of("desk").from).toEqual(["laptop"]);
});

test("only pages that open for me are read", () => {
  expect(machinesToRead(machines, network).map((item) => item.id)).toEqual([
    "laptop",
    "desk",
    "nas",
    "gpu",
    "idle",
  ]);
});

test("each type has one action, which depends on the device", () => {
  const smb = of("nas").services[0]!;
  expect(serviceAction(of("nas"), smb, "apple")).toEqual({
    kind: "open",
    href: "smb://nas.hsulab.internal",
  });
  expect(serviceAction(of("nas"), smb, "other")).toEqual({
    kind: "copy",
    value: "nas.hsulab.internal",
  });
  // Windows does not find the name.
  expect(serviceAction(of("nas"), smb, "windows")).toEqual({ kind: "copy", value: "10.77.1.5" });
  const [ssh, web] = of("gpu").services;
  expect(serviceAction(of("gpu"), ssh!, "apple")).toEqual({ kind: "terminal" });
  expect(serviceAction(of("gpu"), web!, "apple")).toEqual({
    kind: "open",
    href: "https://j.hsulab.net",
  });
  expect(serviceAction(of("gpu"), { ...web!, url: undefined }, "apple")).toEqual({
    kind: "copy",
    value: "http://gpu.hsulab.internal:8888",
  });
  expect(serviceAction(of("friend"), of("friend").services[2]!, "apple")).toBeNull();
  expect(serviceView(of("nas"), smb)).toMatchObject({ page: "service", service: "files" });
  expect(serviceView(of("friend"), of("friend").services[0]!)).toBeNull();
});

test("the list is searched by machine, service, type, port and share, and filtered", () => {
  const find = (query: object) =>
    filterUsable(all, { ...serviceQueryDefaults, ...query }).map((item) => [
      item.id,
      ...item.services.map((service) => service.key),
    ]);
  expect(find({ type: "smb" })).toEqual([
    ["friend", "tcp-445"],
    ["nas", "files"],
  ]);
  expect(find({ q: "nas smb" })).toEqual([["nas", "files"]]);
  expect(find({ q: "成員" })).toEqual([["nas", "files"]]);
  expect(find({ q: "gpu" })).toEqual([["gpu", "ssh", "jupyter"]]);
  expect(find({ scope: "shared", type: "rtmp" })).toEqual([]);
  expect(find({ type: "rtmp" })).toEqual([["desk", "obs"]]);
  expect(find({ kind: "PERSONAL", scope: "shared" })).toHaveLength(1);
  expect(find({ state: "offline" })).toEqual([]);
});
