import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectError } from "../src/features/connect/api/request";
import type {
  DeviceKey,
  Machine,
  MachineDetail,
  Permission,
} from "../src/features/connect/api/types";
import { usable } from "../src/features/connect/requests/answer";
import { keyIdOf, toBase64Url } from "../src/features/connect/signing/bytes";
import { hasReported, ownerWordsName } from "../src/features/connect/enroll/join-words";
import { ShareEnd } from "../src/features/connect/machines/my-access";
import { SshConnect, sshAccount, sshStep } from "../src/features/connect/machines/ssh-connect";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import {
  durationChoices,
  extendDraft,
  newDraft,
  repeatDraft,
} from "../src/features/connect/requests/draft";
import {
  RequestDevice,
  requestDevices,
  requestFailure,
  type RequestDevices,
} from "../src/features/connect/requests/request-sheet";
import { install } from "../src/features/cli/session";

const now = Date.parse("2026-12-24T00:00:00Z");
const hours = (count: number) => new Date(now + count * 3_600_000).toISOString();

describe("what a request starts with", () => {
  test("it asks first for what is not held yet", () => {
    expect(newDraft()).toMatchObject({ forward: true, ssh: false });
    expect(newDraft(["VIEW", "FORWARD"])).toMatchObject({ forward: false, ssh: true });
    expect(newDraft(["VIEW", "SSH"])).toMatchObject({ forward: true, ssh: false });
  });

  test("extending offers only later ends and keeps the same access", () => {
    expect(durationChoices(hours(30), now).map((option) => option.label)).toEqual([
      "7 天",
      "不限期",
    ]);
    expect(durationChoices(undefined, now)).toHaveLength(5);
    // Even a share that outlasts every duration can become permanent.
    expect(durationChoices(hours(24 * 30), now).map((option) => option.label)).toEqual(["不限期"]);
    expect(
      extendDraft(
        {
          permissions: ["VIEW", "SSH"],
          sshAccounts: ["lin"],
          deviceKeyId: "k1",
          expiresAt: hours(3),
        },
        now,
      ),
    ).toEqual({
      forward: false,
      ssh: true,
      accounts: ["lin"],
      duration: "14400",
      reason: "",
      device: "k1",
      extends: hours(3),
    });
  });

  test("asking again repeats the earlier choices", () => {
    expect(
      repeatDraft({
        permissions: ["VIEW", "FORWARD"],
        sshAccounts: [],
        durationSec: null,
        reason: "看資料集",
        deviceKeyId: "k1",
      }),
    ).toMatchObject({ forward: true, ssh: false, duration: "forever", reason: "看資料集" });
  });

  test("a Connect that cannot extend says what to do instead", () => {
    const held = new ConnectError("你已經有這些存取了。", 409, "already_granted");
    expect(requestFailure(held, true)).toContain("到期後重新請求");
    expect(requestFailure(held, false)).toBe("你已經有這些存取了。");
  });
});

test("a share bound to one computer says which", () => {
  const render = (more: object) =>
    renderToStaticMarkup(
      <ShareEnd
        machine={{ id: "m", name: "gpu" }}
        grant={{ expiresAt: null, deviceKeyId: null, deviceLabel: null, ...more } as never}
        label="SSH"
        ask={() => undefined}
      />,
    );
  expect(render({})).not.toContain("只限");
  expect(render({ deviceKeyId: "k", deviceLabel: "MacBook Pro" })).toContain("只限 MacBook Pro");
});

describe("the computer a request is for", () => {
  const publicKey = (label: string) =>
    toBase64Url(new Uint8Array(32).fill(label.charCodeAt(0) + label.length));
  const key = (id: string, kind: DeviceKey["kind"], revokedAt: string | null = null) =>
    ({ id, kind, revokedAt, label: id, publicKey: publicKey(id) }) as DeviceKey;
  const own = async (id: string) => ({
    id,
    name: id,
    machineKeyId: await keyIdOf(publicKey(id)),
  });
  const joined = (...ids: string[]) =>
    ({
      nodes: ids.map((id) => ({ id, address: "10.77.1.5" })),
      selectors: [],
      grants: [],
    }) as unknown as NetworkSnapshot;
  const render = (value: RequestDevices, ssh = false) =>
    renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <RequestDevice
          devices={{ status: "ready", refreshing: false, value }}
          ssh={ssh}
          chosen={value.ready[0]?.id ?? ""}
          onChoose={() => undefined}
          onRetry={() => undefined}
        />
      </QueryClientProvider>,
    );

  test("services: only a joined computer, by its own machine key, never the CLI's", async () => {
    const keys = [
      key("cli", "CLI"),
      key("laptop", "MACHINE"),
      key("desk", "MACHINE"),
      key("gone", "MACHINE", hours(-1)),
      key("pass", "PASSKEY"),
    ];
    const machines = await Promise.all(["laptop", "desk", "gone"].map(own));
    const found = await requestDevices(keys, machines, joined("laptop", "gone"));
    expect(found).toEqual({
      ready: [{ id: "laptop", label: "laptop" }],
      waiting: ["desk"],
      any: "cli",
    });
    expect(render(found)).toContain("laptop");
    expect(render(found)).not.toContain("加入你的電腦");
    // SSH names no computer: nothing to choose.
    expect(render(found, true)).toBe("");
  });

  test("without one, the way to it is right there: joining, or deciding who may connect", () => {
    const html = render({ ready: [], waiting: ["desk"], any: "cli" });
    expect(html).toContain('href="/connect/m/desk"');
    expect(html).toContain("先決定誰可以連線");
    expect(html).toContain('href="/connect/add"');
  });

  test("SSH without any signed-in computer shows both steps to sign one in", () => {
    const html = render({ ready: [], waiting: [], any: null }, true);
    expect(html).toContain("等待你的電腦登入");
    expect(html).toContain(install.unix.command.split(" | ")[0]!.replaceAll("&", "&amp;"));
    expect(html).toContain("hsulab auth login");
  });
});

describe("what the requester can use now", () => {
  const me = "u";
  const request = {
    machineId: "gpu",
    requesterUserId: me,
    status: "APPROVED" as const,
    permissions: ["VIEW", "FORWARD"] as Permission[],
    sshAccounts: [] as string[],
    durationSec: 14_400,
    createdAt: hours(0),
  };
  const laptop = { id: "laptop", name: "laptop", kind: "PERSONAL", mine: true } as Machine;
  const snapshot = (address: string | null, ports?: number, terminal = false) =>
    ({
      nodes: [
        { id: "gpu", name: "gpu", address: "10.77.1.9" },
        { id: "laptop", name: "laptop", address },
      ],
      selectors: [
        { id: "s", type: "user", label: "me", members: ["laptop"] },
        { id: "t", type: "web-terminal", label: "", members: ["web-terminal"] },
      ],
      grants: [
        ...(ports
          ? [
              {
                to: "gpu",
                selector: "s",
                ssh: false,
                ports: [{ proto: "TCP", from: ports, to: ports }],
              },
            ]
          : []),
        ...(terminal ? [{ to: "gpu", selector: "t", ssh: true, ports: [] }] : []),
      ],
    }) as unknown as NetworkSnapshot;
  const machine = (grants: object[] = []) => ({ id: "gpu", grants }) as unknown as MachineDetail;
  const read = {
    machine: machine(),
    machines: [laptop],
    network: snapshot("10.77.1.5"),
    computer: "laptop" as string | null | undefined,
  };

  test("services: open only when the network opens a port to one of their computers", () => {
    expect(usable(request, { ...read, network: snapshot("10.77.1.5", 8888) }, now)).toBe("open");
    // Approved, but the ports were never signed.
    expect(usable(request, read, now)).toBe("waiting");
    expect(usable(request, { ...read, network: snapshot(null) }, now)).toBe("computer");
    expect(usable(request, { ...read, network: null }, now)).toBe("unknown");
    expect(usable({ ...request, permissions: ["VIEW"] }, read, now)).toBe("open");
  });

  test("services: what another of their computers may reach is not the answer", () => {
    const desk = { id: "desk", name: "desk", kind: "PERSONAL", mine: true } as Machine;
    const both = snapshot("10.77.1.5", 8888);
    both.nodes.push({ ...both.nodes[1]!, id: "desk", name: "desk" });
    const of = (computer: string | null | undefined) =>
      usable(request, { ...read, machines: [laptop, desk], network: both, computer }, now);
    expect(of("laptop")).toBe("open");
    expect(of("desk")).toBe("waiting");
    // The key of no computer that joined: no port ever opens to it.
    expect(of(null)).toBe("computer");
    expect(of(undefined)).toBe("unknown");
  });

  test("SSH: a grant bound to one computer opens no login, a share does", () => {
    const ssh = { ...request, permissions: ["VIEW", "SSH"] as Permission[], sshAccounts: ["lin"] };
    const grant = (more: object = {}) => ({
      id: "g",
      grantee: { type: "user", id: me },
      permissions: ["VIEW", "SSH"],
      sshAccounts: ["lin"],
      deviceKeyId: null,
      expiresAt: hours(4),
      revokedAt: null,
      ...more,
    });
    const network = snapshot("10.77.1.5", undefined, true);
    const can = (grants: object[], more: object = {}) =>
      usable({ ...ssh, ...more }, { ...read, machine: machine(grants), network }, now);
    expect(can([grant({ deviceKeyId: "k" })])).toBe("share");
    expect(can([grant()])).toBe("open");
    expect(can([grant({ sshAccounts: ["other"] })])).toBe("share");
    // While it is still to answer, the share it asks to extend is not the answer.
    expect(can([grant({ expiresAt: hours(1) })], { status: "PENDING" })).toBe("share");
    expect(can([grant()], { status: "PENDING" })).toBe("open");
    expect(usable(ssh, { ...read, machine: null }, now)).toBe("unknown");
  });
});

describe("connecting a computer with SSH: the one missing thing", () => {
  const target = { id: "gpu", os: "Ubuntu 24.04", kind: "PERSONAL", mine: true } as const;
  const laptop = { id: "laptop", kind: "PERSONAL", mine: true } as const;
  const rule = (ssh: boolean): NetworkSnapshot["grants"][number] => ({
    to: "gpu",
    selector: "s",
    ports: "all",
    ssh,
  });
  const network = (
    address: string | null,
    grants: NetworkSnapshot["grants"] = [],
  ): NetworkSnapshot => ({
    nodes: [
      { id: "gpu", name: "gpu", owner: "", kind: "PERSONAL", online: true, address, canOpen: true },
    ],
    selectors: [{ id: "s", type: "owner-machines", label: "自己", members: ["laptop"] }],
    grants,
  });
  const ready = {
    portalCert: true,
    account: "lin",
    machines: [laptop],
    network: network("10.77.1.5", [rule(true)]),
  };

  test("in the order it is fixed, and nothing when all is ready", () => {
    expect(sshStep({ ...target, os: "Windows 11" }, ready)).toBe("windows");
    expect(sshStep(target, { ...ready, portalCert: false })).toBe("certificate");
    expect(sshStep(target, { ...ready, account: undefined })).toBe("account");
    expect(sshStep(target, { ...ready, machines: [] })).toBe("computer");
    // The machine itself is not a computer to connect from.
    expect(sshStep(target, { ...ready, machines: [{ ...laptop, id: "gpu" }] })).toBe("computer");
    expect(sshStep(target, { ...ready, network: network(null) })).toBe("address");
    expect(sshStep(target, { ...ready, network: network("10.77.1.5", [rule(false)]) })).toBe(
      "rule",
    );
    expect(sshStep(target, ready)).toBeNull();
    const role = network("10.77.1.5", [rule(true)]);
    role.selectors[0]!.type = "role";
    expect(sshStep(target, { ...ready, network: role })).toBe("rule");
  });

  test("only the owner's own computers get in: everyone else is told so, with no command", () => {
    expect(sshStep({ ...target, mine: false }, ready)).toBe("browser");
    expect(sshStep({ ...target, kind: "LAB" }, ready)).toBe("browser");
    // What the web terminal needs too still comes first.
    expect(sshStep({ ...target, kind: "LAB" }, { ...ready, account: undefined })).toBe("account");
  });

  test("an unread network or list is never blamed", () => {
    expect(sshStep(target, { ...ready, network: null })).toBeNull();
    expect(sshStep(target, { ...ready, machines: null, network: null })).toBeNull();
  });

  test("an administrator who is not on the people list is sent to 管理員 SSH, not to a missing person", () => {
    const render = (signers: object[]) =>
      renderToStaticMarkup(
        <QueryClientProvider client={new QueryClient()}>
          <SshConnect
            {...({
              machine: {
                ...target,
                name: "gpu",
                kind: "LAB",
                ownerUserId: "x",
                grants: [],
                services: [],
                sshLogins: [],
                sshd: null,
                reductions: [],
                capabilities: ["sign"],
                policy: {
                  signers,
                  ssh: {
                    enabled: true,
                    portalCert: true,
                    accountMap: [],
                    sharedServer: { enabled: false, groups: [] },
                  },
                  adminsAllowed: { tunnel: false, sshAccounts: [] },
                },
              },
              access: { can: () => true },
              viewer: { id: "me", username: "lin", isAdmin: true },
              nav: {},
            } as never as Parameters<typeof SshConnect>[0])}
          />
        </QueryClientProvider>,
      );
    expect(render([])).toContain("允許管理員 SSH");
    expect(render([{ userId: "me", username: "lin" }])).toContain("指定你的本機帳號");
  });

  test("an account the machine has comes before one it does not", () => {
    const login = (accounts: string[]) => ({
      source: "grant" as const,
      grantId: "g",
      accounts,
      sameNameDefault: false,
    });
    const sshd = {
      accounts: [{ username: "lin", exists: false, system: false }],
    } as never;
    expect(
      sshAccount({ kind: "PERSONAL", sshLogins: [login(["lin"]), login(["lab"])], sshd }),
    ).toBe("lab");
    expect(sshAccount({ kind: "PERSONAL", sshLogins: [login(["lin"])], sshd })).toBeUndefined();
    expect(sshAccount({ kind: "LAB", sshLogins: [login(["lin"])], sshd })).toBe("lin");
    expect(sshAccount({ kind: "PERSONAL", sshLogins: [], sshd: null })).toBeUndefined();
  });
});

test("a machine has joined only once it has come online", () => {
  expect(hasReported({ online: false, lastOnlineAt: null })).toBe(false);
  expect(hasReported({ online: true, lastOnlineAt: null })).toBe(true);
  // It answered and dropped again: it did join.
  expect(hasReported({ online: false, lastOnlineAt: "2026-12-24T00:00:00Z" })).toBe(true);
  expect(ownerWordsName("LAB")).not.toBe(ownerWordsName("PERSONAL"));
});
