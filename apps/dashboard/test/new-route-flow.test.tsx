import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { AppRoutesOverview } from "../src/features/app-routes/client";
import { NewRouteView } from "../src/features/app-routes/components/new-route-view";
import {
  afterCeremony,
  MachinePicker,
  ServiceChoices,
} from "../src/features/app-routes/components/machine-picker";
import {
  TargetFields,
  toInput,
  type Draft,
} from "../src/features/app-routes/components/route-fields";
import {
  routeSteps,
  stepOfRefusal,
  targetTouched,
} from "../src/features/app-routes/lib/new-route-steps";
import {
  CODE_LENGTH,
  AddMachineBody,
  EnrollmentCodeForm,
  enrollmentCommand,
  installAndRun,
} from "../src/features/connect/enroll/add-page";
import type { MachineDetail } from "../src/features/connect/api/types";
import { install } from "../src/features/cli/session";
import { cliCommands, copyable } from "../src/features/connect/lib/cli-commands";

const hadWindow = "window" in globalThis;
beforeAll(() => {
  if (!hadWindow)
    Object.assign(globalThis, { window: { location: { search: "", pathname: "/" } } });
});
afterAll(() => {
  if (!hadWindow) Reflect.deleteProperty(globalThis, "window");
});

const data: AppRoutesOverview = {
  configured: true,
  wanConfigured: true,
  wanAddress: null,
  allowAnyUpstream: true,
  suffix: "apps.hsulab.test",
  internalSuffix: null,
  infraSuffix: null,
  namespace: "alice",
  zonesAllowed: false,
  labDomains: [],
  labDomainsAllowed: false,
  roles: [],
  networks: [],
  routes: [],
  gateways: [],
  sync: {
    cursor: "c",
    configVersion: null,
    configAt: null,
    generation: 0,
    agents: [],
    notServed: [],
    warnings: [],
  },
};
const flow = (via: "address" | "machine" | null, overview: Partial<AppRoutesOverview> = {}) =>
  renderToStaticMarkup(
    <NewRouteView
      data={{ ...data, ...overview }}
      categories={[]}
      machineScope="mine"
      back={() => {}}
      onCreated={() => {}}
      reload={() => {}}
      via={via}
    />,
  );
const kindChoice = 'name="route-target-kind"';
const reachLine = "直接連線連得到網段裡任何連接埠";

describe("新增自架服務", () => {
  test("the connection comes first, for both ways", () => {
    for (const machine of [true, false])
      expect(routeSteps(machine).map((step) => step.key)).toEqual([
        "connect",
        "basics",
        "access",
        "directory",
        "confirm",
      ]);
    expect(routeSteps(true)[0]).toMatchObject({ label: "連線", title: "選機器與服務" });
    expect(routeSteps(false)[0]).toMatchObject({ label: "連線", title: "服務位址" });
  });

  test("a refusal lands on the step with its field", () => {
    const stepFor = (code: string) => routeSteps(true)[stepOfRefusal(code) ?? -1]?.key;
    for (const code of ["hostname_exists", "invalid_hostname", "reserved_hostname", "slug_exists"])
      expect(stepFor(code)).toBe("basics");
    for (const code of ["not_ip", "blocked_target", "service_not_public", "machine_owner_required"])
      expect(stepFor(code)).toBe("connect");
    for (const code of ["roles_required", "unknown_role"]) expect(stepFor(code)).toBe("access");
    expect(stepOfRefusal("route_revision_conflict")).toBeUndefined();
    expect(stepOfRefusal("toString")).toBeUndefined();
    expect(stepOfRefusal(undefined)).toBeUndefined();
  });

  test("the first page asks for the machine or the address, not for a name", () => {
    const machine = flow("machine");
    expect(machine).toContain("選機器與服務");
    expect(machine).not.toContain('id="route-name"');
    expect(machine).not.toContain(kindChoice);
    expect(machine).not.toContain(reachLine);
    // Nothing picked yet: 下一步 waits.
    expect(machine).toMatch(/<button[^>]*disabled=""[^>]*>/);
    const address = flow("address");
    expect(address).toContain("服務位址");
    expect(address).toContain('id="route-ip"');
    expect(address).not.toContain('id="route-name"');
    expect(address).not.toContain(kindChoice);
    expect(address).toContain(reachLine);
  });

  test("連線方式 is asked when nothing was picked, or the pick cannot be used", () => {
    expect(flow(null)).toContain(kindChoice);
    const noNetworks = flow("address", { allowAnyUpstream: false });
    expect(noNetworks).toContain(kindChoice);
    expect(noNetworks).toContain("選機器與服務");
  });

  test("an existing route's settings keep 連線方式", () => {
    const draft: Draft = {
      name: "Example",
      hostnameLabel: "example",
      ingress: "INTERNAL",
      upstream: { scheme: "http", host: "10.70.50.20", port: 80, insecure: false },
      enabled: true,
      access: "SSO",
      accessRoles: [],
      directoryRoles: [],
      listed: false,
      allowlistText: "",
    };
    const settings = renderToStaticMarkup(
      <TargetFields
        draft={draft}
        set={() => {}}
        suffixes={{ wan: "apps.hsulab.test", internal: "apps.hsulab.test" }}
        roles={[]}
        networks={[]}
        allowAnyUpstream
      />,
    );
    expect(settings).toContain(kindChoice);
    expect(settings).toContain(reachLine);
  });

  test("a picked machine or a typed address counts as input", () => {
    const machine = { machineId: "", service: "", mode: "AUTO" as const };
    const upstream = { scheme: "http" as const, host: "", port: 0, insecure: false };
    expect(targetTouched({ machine, upstream: null })).toBe(false);
    expect(targetTouched({ machine: { ...machine, machineId: "m" }, upstream: null })).toBe(true);
    expect(targetTouched({ machine: null, upstream })).toBe(false);
    expect(targetTouched({ machine: null, upstream: { ...upstream, host: "10.0.0.1" } })).toBe(
      true,
    );
    expect(targetTouched({ machine: null, upstream: { ...upstream, port: 80 } })).toBe(true);
  });
});

describe("the service of a machine", () => {
  const service = (name: string, port: number, more = {}) => ({
    name,
    port,
    protocol: "HTTP",
    publicRoute: false,
    routes: [],
    users: 0,
    mounted: null,
    ...more,
  });
  const machine = (sign: boolean, services: unknown[]) =>
    ({
      id: "m",
      name: "gpu1",
      kind: "PERSONAL",
      mine: sign,
      ownerName: "王小明",
      policyVersion: 1,
      policy: null,
      reductions: [],
      capabilities: sign ? ["reduce", "sign"] : ["reduce"],
      services,
    }) as unknown as MachineDetail;
  const choices = (value: MachineDetail, target = {}) =>
    renderToStaticMarkup(
      <ServiceChoices
        target={{ machineId: "m", service: "", ...target }}
        onChange={() => {}}
        machine={value}
      />,
    );
  const all = [
    service("jupyter", 8888),
    service("open", 3000, { publicRoute: true }),
    service("db", 5432, { protocol: "TCP" }),
    service("ssh", 22),
  ];

  test("every HTTP service can be picked, or a port typed; nothing asks to sign here", () => {
    const html = choices(machine(true, all));
    expect(html).toContain("jupyter");
    expect(html).toContain("open");
    expect(html).toContain("其他連接埠");
    for (const no of ["db", ">ssh<", "允許", "簽署", 'id="route-service-port"'])
      expect(html).not.toContain(no);
    // Nothing declared: the port is all there is to ask.
    expect(choices(machine(true, []))).toContain('id="route-service-port"');
  });

  test("a port typed before is still there, and says when a service already uses it", () => {
    const typed = choices(machine(true, all), { service: "web-8080", port: 8080 });
    expect(typed).toContain('value="8080"');
    expect(choices(machine(true, []), { port: 22 })).toContain("22 是 SSH，不能開放成網址。");
  });

  test("who may not sign picks among the open ones and reads who can open more", () => {
    const html = choices(machine(false, all));
    expect(html).toContain("open");
    expect(html).not.toContain("jupyter");
    expect(html).toContain("其他連接埠要由王小明允許。");
  });

  test("the typed port is never sent to Portal", () => {
    const input = toInput({
      name: "a",
      hostnameLabel: "a",
      upstream: null,
      machine: { machineId: "m", service: "web-8080", mode: "AUTO" },
      machinePort: 8080,
      enabled: true,
      access: "SSO",
      accessRoles: [],
      directoryRoles: [],
      listed: false,
      allowlistText: "",
    });
    expect(input).not.toHaveProperty("machinePort");
    expect(input.machine).toEqual({ machineId: "m", service: "web-8080", mode: "AUTO" });
  });
});

describe("加入機器", () => {
  const body = (isAdmin: boolean) =>
    renderToStaticMarkup(<AddMachineBody isAdmin={isAdmin} onCode={() => {}} />);

  test("在機器上 comes first and starts with the install command", () => {
    const html = body(true);
    const order = ["在機器上", "從電腦", "批次"].map((label) => html.indexOf(label));
    expect(order).toEqual(order.toSorted((a, b) => a - b));
    expect(order[0]).toBeGreaterThan(-1);
    expect(body(false)).not.toContain("批次");
    expect(html).not.toContain("建議");
    expect(html).toContain("個人模式");
    expect(html).toContain("允許這台電腦管理其他機器");
    expect(html).toContain(install.unix.command);
    expect(html).toContain("connect machine add --personal");
    expect(html).toContain("允許 SSH 登入");
    expect(enrollmentCommand("unix", true, true, false)).toBe(
      "hsulab connect machine add --personal --no-ssh",
    );
    expect(enrollmentCommand("unix", false, true, false)).toBe("hsulab connect machine add --code");
    expect(enrollmentCommand("windows", true, true, false)).not.toContain("--no-ssh");
    expect(html).not.toContain("--code");
    expect(html).not.toContain("enrollment-code");
  });
  test("one command matches the platform, account authority and installation choice", () => {
    for (const platform of ["unix", "windows"] as const)
      for (const personal of [true, false]) {
        const flag = personal ? "--personal" : "--code";
        const plain = enrollmentCommand(platform, personal, true);
        expect(plain).toBe("hsulab connect machine add " + flag);
        const combined = enrollmentCommand(platform, personal, false);
        expect(combined).toContain(install[platform].command);
        expect(
          combined.endsWith("connect machine add " + flag + (platform === "windows" ? " }" : "")),
        ).toBe(true);
        expect(combined).not.toContain(personal ? "--code" : "--personal");
      }
  });

  test("management and batch targets keep their own installation and privilege choices", () => {
    for (const platform of ["unix", "windows"] as const) {
      for (const command of [
        cliCommands.addOverSsh,
        cliCommands.joinToken,
        cliCommands.joinWithToken,
      ]) {
        expect(installAndRun(platform, true, command)).toBe(command);
        const combined = installAndRun(platform, false, command);
        expect(combined).toContain(install[platform].command);
        expect(combined).toContain(command.slice("hsulab ".length));
        expect(combined).not.toContain("--personal");
        expect(combined).not.toContain("--no-ssh");
        if (command === cliCommands.joinWithToken) {
          expect(copyable(combined)).toEndWith("--kind LAB --join-secret ");
          expect(copyable(combined)).not.toContain("<token>");
          expect(copyable(combined).split("{").length).toEqual(
            copyable(combined).split("}").length,
          );
        }
      }
    }
  });
  test("every exit of a finished ceremony selects the new machine, a cancelled one none", () => {
    // 完成 and ✕ (machines), the quiet link (machine), Esc (add).
    for (const name of ["machines", "machine", "add"])
      expect(afterCeremony({ name }, "gpu1")).toEqual({ adding: null, joined: "gpu1" });
    expect(afterCeremony({ name: "add" }, null)).toEqual({ adding: "add", joined: null });
    expect(afterCeremony({ name: "machines" }, null)).toEqual({ adding: null, joined: null });
  });

  test("a machine whose terminal is not answered waits to join; it is not called offline", () => {
    const render = (lastOnlineAt: string | null) => {
      const client = new QueryClient();
      const item = {
        id: "m",
        name: "gpu3",
        kind: "PERSONAL",
        mine: true,
        online: false,
        lastOnlineAt,
      };
      client.setQueryData(["connect", "machines", "mine"], { items: [item] });
      return renderToStaticMarkup(
        <QueryClientProvider client={client}>
          <MachinePicker
            target={{ machineId: "m", service: "" }}
            scope="mine"
            onChange={() => {}}
            fallback={null}
          />
        </QueryClientProvider>,
      );
    };
    const waiting = render(null);
    expect(waiting).toContain("回到終端機完成");
    expect(waiting).toContain("等待加入");
    expect(waiting).not.toContain("離線");
    expect(render("2026-12-24T00:00:00Z")).toContain("目前離線；上線後就會開始運作。");
  });

  test("the sample code looks like a real one", () => {
    const html = renderToStaticMarkup(
      <EnrollmentCodeForm form onCode={() => {}} code="" setCode={() => {}} />,
    );
    const sample = /裝置代碼: ([A-Z0-9-]+)/.exec(html)?.[1];
    expect(sample).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/);
    expect(sample!.replace("-", "")).toHaveLength(CODE_LENGTH);
    expect(html).toContain(`${CODE_LENGTH} 個英數字的加入代碼`);
    expect(html).not.toContain("8 個英數字");
  });
});
