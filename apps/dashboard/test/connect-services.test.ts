import { describe, expect, spyOn, test } from "bun:test";
import { focusManager, QueriesObserver, QueryClient } from "@tanstack/react-query";
import type { Machine, MachineDetail } from "../src/features/connect/api/types";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import { MANY_REFRESH_MS, oneOfMany } from "../src/features/connect/lib/query";
import { declare, landed, newService, nextType } from "../src/features/connect/services/declare";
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
  staysShown,
  servicesFor,
  usableMachines,
  withPresence,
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
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";
  expect(deviceOf(mac)).toBe("mac");
  // Phones and tablets cannot join Connect, so nothing opens there; an iPad says it is a Mac.
  expect(deviceOf(mac, 5)).toBe("other");
  expect(deviceOf("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)", 5)).toBe("other");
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

test("my own web page with a public URL is listed without any share", () => {
  const web = { name: "expose-5273", protocol: "HTTP", port: 5273 };
  const routes = [{ host: "lab.apps.hsulab.net" }];
  const listed = (mine: boolean, more: object) =>
    servicesFor({
      id: "desk",
      rules: [],
      detail: detail(desk, [{ ...web, ...more }]),
      network,
      mine,
    }).map((service) => service.url);
  expect(listed(true, { routes })).toEqual(["https://lab.apps.hsulab.net"]);
  expect(listed(true, {})).toEqual([]);
  expect(listed(false, { routes })).toEqual([]);
});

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
  expect(serviceAction(of("nas"), smb, "mac")).toEqual({
    kind: "open",
    href: "smb://nas.hsulab.internal",
  });
  expect(serviceAction(of("nas"), smb, "other")).toEqual({
    kind: "copy",
    value: "nas.hsulab.internal",
  });
  expect(serviceAction(of("nas"), smb, "windows")).toEqual({
    kind: "copy",
    value: "nas.hsulab.internal",
  });
  const [ssh, web] = of("gpu").services;
  expect(serviceAction(of("gpu"), ssh!, "mac")).toEqual({ kind: "terminal" });
  expect(serviceAction(of("gpu"), web!, "mac")).toEqual({
    kind: "open",
    href: "https://j.hsulab.net",
  });
  for (const device of ["mac", "windows", "other"] as const)
    expect(serviceAction(of("gpu"), { ...web!, url: undefined }, device)).toEqual({
      kind: "copy",
      value: "http://gpu.hsulab.internal:8888",
    });
  expect(serviceAction(of("friend"), of("friend").services[2]!, "mac")).toBeNull();
  expect(serviceView(of("nas"), smb)).toMatchObject({ page: "service", service: "files" });
  expect(serviceView(of("friend"), of("friend").services[0]!)).toBeNull();
});

describe("SSH, by the network's own answer", () => {
  const entrance = { id: "term", type: "web-terminal" as const, label: "", members: ["t"] };
  const see = (
    grants: NetworkSnapshot["grants"],
    { to = desk, more = {}, read = true }: { to?: Machine; more?: object; read?: boolean } = {},
  ) => {
    const found = usableMachines(
      [laptop, to],
      {
        nodes: [node("laptop"), node(to.id)],
        selectors: [
          { id: "own", type: "owner-machines", label: "", members: ["laptop", "desk"] },
          { id: "me", type: "user", label: "lin", members: ["laptop"], mine: true },
          entrance,
        ],
        grants,
      },
      read
        ? new Map([
            [
              to.id,
              detail(to, [], { sshLogin: { accounts: ["lin"], sameNameDefault: false }, ...more }),
            ],
          ])
        : new Map(),
    ).find((item) => item.id === to.id)!;
    return { machine: found, ssh: found.services.find((item) => item.type.key === "ssh") };
  };
  const terminal = { to: "desk", selector: "term", ports: [tcp(22)], ssh: true };

  test("my own computers log in through 我的其他機器, without the web terminal", () => {
    for (const ports of [[tcp(22)], "all" as const]) {
      const { machine: at, ssh } = see([{ to: "desk", selector: "own", ports, ssh: true }]);
      expect(ssh).toMatchObject({ login: "computer" });
      expect(ssh).not.toHaveProperty("closed");
      expect(serviceLabels(at.services)).toEqual(["SSH"]);
      // Nothing for the browser to open: the address, for `ssh`.
      expect(serviceAction(at, ssh!, "mac")).toEqual({
        kind: "copy",
        value: "desk.hsulab.internal",
      });
    }
    const both = see([{ to: "desk", selector: "own", ports: "all", ssh: true }, terminal]);
    expect(both.ssh).toMatchObject({ login: "terminal" });
  });

  test("a rule without accounts, or a machine with logins off, gives none", () => {
    expect(see([{ to: "desk", selector: "own", ports: "all", ssh: false }]).ssh).toBeUndefined();
    const off = { reductions: [{ id: "r", kind: "disable_portal_cert", target: "" }] };
    const rule = { to: "desk", selector: "own", ports: "all" as const, ssh: true };
    expect(see([rule], { more: off }).ssh).toBeUndefined();
  });

  test("a rule for a person opens the terminal, never port 22 itself", () => {
    const rule = { to: "gpu", selector: "me", ports: [tcp(22)], ssh: true };
    // hsulabd takes the network login from the owner's machines only.
    expect(see([rule], { to: gpu }).ssh).toMatchObject({ closed: true });
    const open = [rule, { ...terminal, to: "gpu" }];
    expect(see(open, { to: gpu }).ssh).toMatchObject({ login: "terminal" });
    // Its page could not be read: the rule names an account, so nothing says 「還不能登入」.
    expect(see(open, { to: gpu, read: false }).ssh).toMatchObject({ login: "terminal" });
  });
});

test("the network says who is online, not the list, which hides it for machines not shared", () => {
  const listed = machine("nas", { kind: "LAB", online: false });
  const [found] = usableMachines(
    [listed],
    {
      nodes: [node("nas", { canOpen: false, online: true })],
      selectors: [{ id: "role", type: "role", label: "成員", members: [], mine: true }],
      grants: [{ to: "nas", selector: "role", ports: [tcp(445)], ssh: false }],
    },
    new Map(),
  );
  expect(found!.online).toBe(true);
  expect(filterUsable([found!], { ...serviceQueryDefaults, state: "online" })).toHaveLength(1);
  // A machine the network does not list keeps what the list says.
  expect(withPresence([listed], { nodes: [], selectors: [], grants: [] })[0]!.online).toBe(false);
});

test("a machine shared a moment ago never takes the content away again", () => {
  expect(staysShown(false, true, true)).toBe(false);
  expect(staysShown(false, true, false)).toBe(true);
  expect(staysShown(true, true, true)).toBe(true);
  expect(staysShown(true, false, false)).toBe(false);
});

test("many reads are not made again for coming back to the window, only for a change", async () => {
  const client = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } });
  client.mount();
  let reads = 0;
  const since = Date.now();
  const watch = (streaming: boolean, from: number | null) =>
    new QueriesObserver(
      client,
      ["a", "b"].map((id) => ({
        queryKey: ["connect", "machine", id],
        queryFn: async () => ++reads,
        ...oneOfMany(streaming, () => from),
      })),
    ).subscribe(() => undefined);
  const settle = () => new Promise((done) => setTimeout(done, 5));
  let stop = watch(true, since);
  await settle();
  expect(reads).toBe(2);
  const clock = spyOn(Date, "now").mockReturnValue(since + 3_600_000);
  try {
    focusManager.setFocused(false);
    focusManager.setFocused(true);
    await settle();
    // Another page of Connect while the stream goes on hearing.
    stop();
    stop = watch(true, since);
    await settle();
    expect(reads).toBe(2);
    await client.invalidateQueries({ queryKey: ["connect", "machine", "a"] });
    expect(reads).toBe(3);
    // Nobody listened in between: what was read before that is read again.
    stop();
    stop = watch(true, since + 3_600_000);
    await settle();
    expect(reads).toBe(4);
  } finally {
    stop();
    clock.mockRestore();
    focusManager.setFocused(undefined);
    client.unmount();
  }
  expect(oneOfMany(false).refetchInterval).toBe(MANY_REFRESH_MS);
  expect(oneOfMany(true).refetchInterval).toBe(false);
});

test("what a half-finished signing declared is a service of the machine, not a conflict", () => {
  const smb = { name: "smb", protocol: "TCP" as const, port: 445 };
  const entry = newService("smb");
  const sent = new Map([[entry.id, smb]]);
  expect(landed(sent, []).size).toBe(0);
  expect([...landed(sent, [smb])]).toEqual([[entry.id, "smb"]]);
  // Under another name by then: it is that service.
  expect([...landed(sent, [{ ...smb, name: "files" }]).values()]).toEqual(["files"]);
  // Typed over a service that was there before, it is still a conflict.
  expect(landed(new Map(), [smb]).size).toBe(0);
  expect(declare([entry], [smb])[0]).toHaveProperty("problem");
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
  expect(filterUsable(all, { ...serviceQueryDefaults, scope: "mine" }).every((m) => m.mine)).toBe(
    true,
  );
  expect(find({ scope: "shared", type: "rtmp" })).toEqual([]);
  expect(find({ type: "rtmp" })).toEqual([["desk", "obs"]]);
  expect(find({ kind: "PERSONAL", scope: "shared" })).toHaveLength(1);
  expect(find({ state: "offline" })).toEqual([]);
});
