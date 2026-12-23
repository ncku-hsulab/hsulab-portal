import { describe, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectError } from "../src/features/connect/api/request";
import type { DeviceKey } from "../src/features/connect/api/types";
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
  const key = (id: string, kind: DeviceKey["kind"], revokedAt: string | null = null) =>
    ({ id, kind, revokedAt, label: id }) as DeviceKey;
  const render = (keys: Parameters<typeof RequestDevice>[0]["keys"]) => {
    const devices = keys.status === "ready" ? requestDevices(keys.value.keys) : [];
    return renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <RequestDevice
          keys={keys}
          devices={devices}
          chosen={devices[0]?.id ?? ""}
          onChoose={() => undefined}
          onRetry={() => undefined}
        />
      </QueryClientProvider>,
    );
  };

  test("without one, both steps to add it are right there", () => {
    const html = render({
      status: "ready",
      refreshing: false,
      value: { keys: [key("p", "PASSKEY"), key("m", "MACHINE"), key("old", "CLI", hours(-1))] },
    });
    expect(html).toContain("等待你的電腦登入");
    expect(html).toContain(install.unix.command.split(" | ")[0]!.replaceAll("&", "&amp;"));
    expect(html).toContain("hsulab auth login");
  });

  test("a signed-in one is offered, and a failed read can be retried", () => {
    const html = render({
      status: "ready",
      refreshing: false,
      value: { keys: [key("MacBook Pro", "CLI")] },
    });
    expect(html).toContain("MacBook Pro");
    expect(html).not.toContain("hsulab auth login");
    expect(render({ status: "error", message: "暫時無法連線。", unreachable: true })).toContain(
      "重新載入電腦",
    );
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
    selectors: [{ id: "s", type: "role", label: "同學", members: ["laptop"] }],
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
    expect(sshAccount({ sshLogins: [login(["lin"]), login(["lab"])], sshd })).toBe("lab");
    expect(sshAccount({ sshLogins: [login(["lin"])], sshd })).toBe("lin");
    expect(sshAccount({ sshLogins: [], sshd: null })).toBeUndefined();
  });
});

test("a machine has joined only once it has come online", () => {
  expect(hasReported({ online: false, lastOnlineAt: null })).toBe(false);
  expect(hasReported({ online: true, lastOnlineAt: null })).toBe(true);
  // It answered and dropped again: it did join.
  expect(hasReported({ online: false, lastOnlineAt: "2026-12-24T00:00:00Z" })).toBe(true);
  expect(ownerWordsName("LAB")).not.toBe(ownerWordsName("PERSONAL"));
});
