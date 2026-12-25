import { ConnectError } from "../src/features/connect/api/request";
import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  AccessRequest,
  DeletionPreview,
  DeviceLinkRequest,
  MachineDetail,
  PolicyVersion,
} from "../src/features/connect/api/types";
import {
  deleteOptionsFor,
  removalLines,
  removedMessage,
} from "../src/features/connect/deletion/remove-machine";
import type { Usable } from "../src/features/connect/requests/answer";
import { codeEnded, lifeAt, lifeWords } from "../src/features/connect/enroll/code-life";
import {
  describeGenesis,
  kindRefused,
  previewState,
  signersLine,
} from "../src/features/connect/enroll/enroll-page";
import {
  addPasskeyTitle,
  retiredRefusal,
  RETIRED_PASSKEY,
  unusable,
  rootCandidate,
  signingPasskeys,
} from "../src/features/connect/signing-devices/chain-bootstrap";
import { passkeyCanSign } from "../src/features/connect/signing-devices/linkable-passkey";
import { ANOTHER_PASSKEY_FIRST } from "../src/features/connect/signing/revocation";
import { grantEnd, left, presence } from "../src/features/connect/lib/format";
import { nextStep, outcome } from "../src/features/connect/requests/request-page";
import {
  DeviceCompare,
  grantSentence,
  requestSentence,
  untilLabel,
} from "../src/features/connect/requests/approve-ceremony";
import {
  accountOperations,
  confirmationState,
} from "../src/features/connect/machines/account-confirm";
import { signedBy } from "../src/features/connect/machines/history";
import { effectivePolicy, reductionLabel } from "../src/features/connect/machines/reductions";
import { collapseBursts, line } from "../src/features/connect/machines/activity";
import {
  describeDeviceLink,
  linkState,
  normalizeLinkCode,
} from "../src/features/connect/signing-devices/device-link-page";
import {
  activeSigners,
  leftoverPasskeys,
} from "../src/features/connect/signing-devices/active-signers";
import { gateStep } from "../src/features/connect/signing/passkey-gate";
import {
  describeChainRoot,
  needsAnotherPasskey,
  PASSKEY_STOP_WARNING,
  signerFor,
  signingState,
} from "../src/features/connect/signing-devices/signers";
import {
  interfaceNames,
  interfaceRate,
  LIVE_JOIN_SECONDS,
  toSlots,
} from "../src/features/connect/machines/usage";
import { mergeSamples } from "../src/features/connect/api/live";
import { requestStatus, requestTitle } from "../src/features/connect/requests/inbox";
import { extraRows, resultTitle, signVerb } from "../src/features/connect/signing/sign-stage";
import { appliedToastTitle } from "../src/features/connect/signing/review";
import { passkeyWaiting } from "@ncku-hsulab/ui/full-screen";

describe("signing step", () => {
  const review = {
    sentence: [
      { text: "讓 王小明 在 gpu1 上用 SSH 登入 " },
      { text: "root", strong: true },
      { text: " 帳號。" },
    ],
    rows: [
      { label: "對象", value: "王小明" },
      { label: "本機帳號", value: "root", tone: "warn" as const },
      { label: "有效期間", value: "4 小時，到 20:12 自動結束" },
    ],
  };

  test("rows the sentence already says are left out", () => {
    expect(extraRows(review).map((row) => row.label)).toEqual(["有效期間"]);
  });

  test("an end time the sentence already names is not repeated", () => {
    const shared = {
      sentence: [
        {
          text: "讓 李老師 在 gpu1 上使用 Connect 已設定的所有服務，到 12 月 7 日（週一）18:08 為止。",
        },
      ],
      rows: [{ label: "有效期間", value: "7 天，到 12 月 7 日（週一）18:08 自動結束" }],
    };
    expect(extraRows(shared)).toEqual([]);
  });

  test("the action names the sensor and the verb, not the signature", () => {
    expect(signVerb()).toBe("簽署");
    expect(signVerb("簽署並生效")).toBe("簽署");
    expect(signVerb("簽署並加入")).toBe("加入");
    expect(signVerb("用 Passkey 簽署並建立")).toBe("建立");
  });

  test("the result says whether the machine applied it", () => {
    expect(resultTitle({ version: 3, applied: "machine" })).toBe("已生效");
    expect(resultTitle({ version: 3, applied: "queued" })).toBe("上線後生效");
    expect(resultTitle({ version: 3, applied: "sent" })).toBe("套用中…");
    expect(resultTitle(undefined, "已建立簽名鏈")).toBe("已建立簽名鏈");
    expect(appliedToastTitle("sent", "gpu1")).toBe("已送到 gpu1，套用中…");
    expect(appliedToastTitle("machine", "gpu1")).toBe("已生效 · gpu1");
  });
});

describe("machine removal cascade (U4)", () => {
  const preview: DeletionPreview = {
    machineId: "m",
    routes: [{ routeId: "r", host: "jupyter.hsulab.net", service: "jupyter" }],
    grants: [
      {
        id: "g",
        grantee: { type: "user", id: "u" },
        permissions: ["VIEW"],
        sshAccounts: [],
        deviceKeyId: null,
        expiresAt: null,
        policyVersion: 1,
        requestId: null,
        revokedAt: null,
        createdAt: "2026-11-01T00:00:00Z",
      },
    ],
    localAccounts: [
      { username: "xiaoming", homeBytes: 1024 ** 3 },
      { username: "chen", homeBytes: 2 * 1024 ** 3 },
    ],
    online: true,
    lastSeenAt: "2026-11-29T12:00:00Z",
    openSessions: 2,
  };
  const offline = { ...preview, online: false, lastSeenAt: "2026-11-29T09:00:00Z" };
  const noon = Date.parse("2026-11-29T12:00:00Z");

  test("accounts stay listed under 保留 unless chosen", () => {
    const lines = removalLines({ name: "gpu1" }, preview, false, true);
    expect(lines.removed).toEqual([
      "機器 gpu1，hsulabd 停止並解除安裝",
      "對外網址 jupyter.hsulab.net，立即停止",
      "1 項存取，2 個連線會中斷",
    ]);
    expect(lines.kept[0]).toContain("2 個本機帳號與家目錄（共 3.00 GiB）");
  });

  test("choosing them moves them to 一起刪除", () => {
    const lines = removalLines({ name: "gpu1" }, preview, true, true);
    expect(lines.removed.at(-1)).toContain("本機帳號與家目錄");
    expect(lines.kept).toEqual([]);
  });

  test("offline, the accounts are queued or stay, with when it was last seen", () => {
    const queued = removalLines({ name: "gpu1" }, offline, true, true, noon);
    expect(queued.removed.at(-1)).toContain("24 小時內上線時刪除");
    expect(queued.kept).toEqual(["機器離線（3 小時前上線）：入口立即移除，機器上線後自動清除。"]);
    const kept = removalLines({ name: "gpu1" }, offline, false, true, noon);
    expect(kept.kept[0]).toContain("留在電腦上");
  });

  test("the delete call follows the removal's result (T-B6)", () => {
    expect(deleteOptionsFor(null, false)).toEqual({});
    expect(deleteOptionsFor(null, true)).toEqual({ accounts: "keep" });
    expect(deleteOptionsFor({ state: "done", removalId: "r" }, true)).toEqual({
      accountRemovalId: "r",
    });
    expect(deleteOptionsFor({ state: "queued", removalId: "r", expiresAt: "x" }, true)).toEqual({
      accountRemovalId: "r",
      accounts: "queue",
    });
    expect(deleteOptionsFor({ state: "failed", removalId: "r", code: null }, true)).toBeNull();
  });

  test("the toast after removal says what happened to the accounts", () => {
    expect(removedMessage("gpu1", null)).toEqual({ ok: true, text: "已移除 gpu1" });
    expect(
      removedMessage("gpu1", { state: "queued", removalId: "r", expiresAt: "x" }).text,
    ).toContain("上線後刪除");
    const failed = removedMessage("gpu1", { state: "failed", removalId: "r", code: "expired" });
    expect(failed.ok).toBe(false);
    expect(failed.text).toContain("24 小時內沒有連線");
  });

  test("a non-signer is told why, offline machines say when it happens", () => {
    const lines = removalLines({ name: "gpu1" }, offline, false, false);
    expect(lines.kept[0]).toContain("刪除本機帳號需要擁有者簽署");
    expect(lines.kept[1]).toContain("機器上線後自動清除");
  });
});

describe("requests, enrollment and wording", () => {
  const request: AccessRequest = {
    id: "r",
    machineId: "m",
    requesterUserId: "u",
    permissions: ["VIEW", "SSH"],
    sshAccounts: ["xiaoming"],
    durationSec: 14_400,
    reason: "跑實驗",
    status: "PENDING",
    expiresAt: "2026-12-01T00:00:00Z",
    decidedAt: null,
    grantId: null,
    createdAt: "2026-11-30T00:00:00Z",
    requesterName: "王小明",
    requesterChainRootKeyId: null,
    decidedByName: null,
    machineName: "gpu1",
    requesterDevice: {
      keyId: "sha256:66687aadf862bd776c8fc18b8e9f8e20089714856ee233b3902a591d0d5f2925",
      publicKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      words: "gut jolt salsa tiara uncle rice",
      label: "ThinkPad X1",
    },
    grantEndsAt: null,
  };

  test("the approver sees the device name and its six words before signing", () => {
    const device = request.requesterDevice!;
    const html = renderToStaticMarkup(
      <DeviceCompare
        device={device}
        checked={{ ok: true, keyId: device.keyId, words: device.words.split(" ") }}
        heading="只限 王小明 的 ThinkPad X1"
        hint="請 王小明 念出螢幕上的 6 個字，和下面一樣再核准"
      />,
    );
    expect(html).toContain("只限 王小明 的 ThinkPad X1");
    expect(html).toContain("和下面一樣再核准");
    for (const word of device.words.split(" ")) expect(html).toContain(word);
    expect(html).toContain('aria-label="ThinkPad X1 的金鑰指紋"');
  });

  test("words that do not match the key show the refusal, not the words", () => {
    const html = renderToStaticMarkup(
      <DeviceCompare
        device={request.requesterDevice!}
        checked={{ ok: false, reason: "mismatch" }}
        heading="只限 王小明 的 ThinkPad X1"
        hint="比對"
      />,
    );
    expect(html).toContain("裝置指紋對不上，不要核准。");
    expect(html).not.toContain("gut");
  });

  test("ended requests read as one title and one line", () => {
    const base = {
      decidedAt: null,
      grantEndsAt: null,
      expiresAt: "2026-12-01T00:00:00Z",
    };
    const names = { who: "王小明", machineName: "gpu1", decider: "林小華" };
    expect(outcome({ ...base, status: "DENIED" }, { ...names, incoming: false }).title).toBe(
      "這個請求沒有被核准",
    );
    expect(outcome({ ...base, status: "EXPIRED" }, { ...names, incoming: true }).line).toContain(
      "王小明 可以重新請求",
    );
    expect(outcome({ ...base, status: "CANCELLED" }, { ...names, incoming: false }).tone).toBe(
      "quiet",
    );
  });

  test("an approved request says 可以使用 only when something is open", () => {
    const approved = {
      status: "APPROVED",
      decidedAt: null,
      grantEndsAt: null,
      expiresAt: "2026-12-01T00:00:00Z",
    } as const;
    const names = { who: "王小明", machineName: "gpu1", decider: "林小華", incoming: false };
    const of = (can: Usable) => outcome(approved, { ...names, can });
    expect(of("open")).toMatchObject({ tone: "good", title: "可以使用 gpu1 了" });
    for (const can of ["waiting", "computer", "share", "unknown"] as const) {
      expect(of(can).title).not.toContain("可以使用");
      expect(of(can).tone).not.toBe("good");
    }
    expect(of("share").line).toContain("林小華");
  });

  test("an answered request leads the requester on: to the machine, or to asking again", () => {
    const now = Date.parse("2026-12-01T00:00:00Z");
    const at = (status: AccessRequest["status"], grantEndsAt: string | null = null) =>
      nextStep({ status, grantEndsAt, machineName: "gpu1" }, false, now);
    expect(at("APPROVED")).toBe("open");
    expect(at("APPROVED", "2026-12-01T01:00:00Z")).toBe("open");
    expect(at("APPROVED", "2026-11-30T01:00:00Z")).toBe("again");
    for (const status of ["DENIED", "EXPIRED", "CANCELLED"] as const)
      expect(at(status)).toBe("again");
    // Nothing for the approver, or for a machine that is gone.
    expect(nextStep({ ...request, status: "DENIED" }, true, now)).toBeNull();
    expect(
      nextStep({ ...request, status: "DENIED", machineName: undefined }, false, now),
    ).toBeNull();
  });

  test("the requester's own view says what was asked", () => {
    expect(requestSentence("gpu1", ["VIEW", "SSH"])).toBe("你請求用 SSH 登入 gpu1");
    expect(requestSentence("gpu1", ["VIEW", "FORWARD"])).toBe("你請求使用 gpu1 的服務");
  });

  test("an approved request names when its access ends", () => {
    const now = Date.parse("2026-11-30T02:00:00Z");
    expect(grantEnd("2026-11-30T05:00:00Z", now)).toMatch(/^到 .*（剩 3 小時）$/);
    expect(grantEnd("2026-11-30T01:00:00Z", now)).toMatch(/^存取已於 .* 結束$/);
    expect(grantEnd(null, now)).toBe("不限期");
  });

  test("a request reads as one line", () => {
    expect(requestTitle(request, true)).toBe("王小明 要求 gpu1 的 SSH（xiaoming） · 4 小時");
    expect(requestTitle(request, false)).toBe("gpu1 的 SSH（xiaoming） · 4 小時");
  });

  test("a pending request past its time reads as expired", () => {
    const now = Date.parse("2026-12-02T00:00:00Z");
    expect(requestStatus(request, now).label).toBe("已過期");
    expect(requestStatus(request, Date.parse("2026-11-30T12:00:00Z")).label).toBe("待核准");
  });

  test("the genesis review defaults admins to not allowed and warns when allowed", () => {
    const base = {
      kind: "PERSONAL",
      ssh: { enabled: true, portalCert: false },
      adminsAllowed: { tunnel: false },
    };
    const me = [{ userId: "u", name: "林小華", chainRootKeyId: "sha256:00" }];
    expect(describeGenesis(base, "gpu3", me).risks).toEqual([]);
    expect(
      describeGenesis({ ...base, adminsAllowed: { tunnel: true } }, "gpu3", me).risks,
    ).toHaveLength(1);
  });

  test("how many administrators sign a lab machine is one line, and is said once", () => {
    expect(signersLine(1)).toBe("1 位管理員可以簽署變更");
    expect(signersLine(50)).toBe("50 位管理員都可以簽署變更");
    const lab = describeGenesis(
      { kind: "LAB", ssh: {}, adminsAllowed: { tunnel: false } },
      "gpu3",
      [{ userId: "a", name: "林小華", username: "lin", chainRootKeyId: "sha256:01" }],
    );
    expect(lab.risks).toEqual([]);
    expect(JSON.stringify(lab)).not.toContain("林小華");
  });

  test("presence and time left", () => {
    const now = Date.parse("2026-11-30T12:00:00Z");
    expect(
      presence(
        { online: false, transport: null, lastOnlineAt: "2026-11-30T09:00:00Z" } as never,
        now,
      ).label,
    ).toBe("離線 · 3 小時前上線");
    expect(left("2026-11-30T15:00:00Z", now)).toBe("剩 3 小時");
  });

  test("samples land in their time slots; gaps stay empty", () => {
    const end = Date.parse("2026-11-30T12:00:10Z");
    const series = toSlots(
      [
        { t: "2026-11-30T12:00:00Z", cpuPercent: 40, memoryUsedBytes: 0 },
        { t: "2026-11-30T12:00:09Z", cpuPercent: 60, memoryUsedBytes: 0 },
      ],
      (sample) => sample.cpuPercent,
      6,
      2,
      end,
    );
    expect(series.values).toEqual([40, null, null, null, null, 60]);
    expect(series.now).toBe(60);
  });

  test("one empty slot between two readings is bridged; longer gaps stay empty", () => {
    const end = Date.parse("2026-11-30T12:00:10Z");
    const at = (second: number, cpu: number) => ({
      t: `2026-11-30T12:00:${String(second).padStart(2, "0")}Z`,
      cpuPercent: cpu,
      memoryUsedBytes: 0,
    });
    const slots = (samples: ReturnType<typeof at>[]) =>
      toSlots(samples, (sample) => sample.cpuPercent, 6, 2, end).values;
    // Lone empty slots between readings are filled with their neighbours' mean.
    expect(slots([at(0, 10), at(1, 30), at(5, 40), at(9, 60)])).toEqual([10, 30, 35, 40, 50, 60]);
    // Two empty slots in a row are an outage: the pen lifts.
    expect(slots([at(0, 10), at(5, 40), at(9, 60)])).toEqual([10, null, null, 40, 50, 60]);
  });

  test("即時 joins the minute-apart history to the stream; a longer silence lifts the pen", () => {
    // Production (2026-12-07): the stream opens with one stored sample, the page reads the
    // minutes before (60 s apart), then samples arrive every 2 s. A line joins all of them.
    const end = Date.parse("2026-12-07T12:05:00Z");
    const sample = (at: number, cpu: number) => ({
      t: new Date(at).toISOString(),
      cpuPercent: cpu,
      memoryUsedBytes: 0,
    });
    const history = [0, 60, 120, 180].map((second) =>
      sample(Date.parse("2026-12-07T12:00:30Z") + second * 1000, 20),
    );
    const stream = Array.from({ length: 20 }, (_, index) => sample(end - 1000 - index * 2002, 40));
    const series = toSlots(
      [...history, ...stream],
      (entry) => entry.cpuPercent,
      150,
      2,
      end,
      LIVE_JOIN_SECONDS,
    );
    const firstDrawn = series.path.findIndex((value) => value !== null);
    const drawn = series.path.slice(firstDrawn);
    expect(drawn.every((value) => value !== null)).toBe(true);
    // The readout between two readings is the nearer reading, never a made-up one.
    expect(new Set(series.values.filter((value) => value !== null))).toEqual(new Set([20, 40]));
    expect(series.now).toBe(40);
    // Two minutes without a sample is an outage.
    const gap = toSlots(
      [sample(end - 200_000, 10), sample(end - 1000, 10)],
      (entry) => entry.cpuPercent,
      150,
      2,
      end,
      LIVE_JOIN_SECONDS,
    );
    expect(gap.path.filter((value) => value !== null)).toHaveLength(2);
  });

  test("live samples merge by time, once each, within the window", () => {
    const now = Date.parse("2026-12-07T12:05:00Z");
    const sample = (second: number) => ({
      t: new Date(now - second * 1000).toISOString(),
      cpuPercent: second,
      memoryUsedBytes: 0,
    });
    const merged = mergeSamples([sample(4), sample(2)], [sample(60), sample(2), sample(3600)], now);
    expect(merged.map((entry) => entry.cpuPercent)).toEqual([60, 4, 2]);
  });
});

describe("network interfaces under 網路", () => {
  const at = (interfaces?: { name: string; rxBytesPerSec: number; txBytesPerSec: number }[]) => ({
    t: "2026-12-06T12:00:00Z",
    cpuPercent: 0,
    memoryUsedBytes: 0,
    interfaces,
  });
  test("hardware first in inventory order, then the rest by traffic", () => {
    const samples = [
      at([
        { name: "docker0", rxBytesPerSec: 50, txBytesPerSec: 0 },
        { name: "eno2", rxBytesPerSec: 1, txBytesPerSec: 0 },
        { name: "tailscale0", rxBytesPerSec: 90, txBytesPerSec: 0 },
      ]),
      at([{ name: "eno1", rxBytesPerSec: 5, txBytesPerSec: 5 }]),
    ];
    expect(interfaceNames(samples, ["eno1", "eno2"])).toEqual([
      "eno1",
      "eno2",
      "tailscale0",
      "docker0",
    ]);
    expect(interfaceNames(samples, [], 2)).toEqual(["tailscale0", "docker0"]);
  });
  test("one interface is the totals again: no rows; older daemons send none", () => {
    expect(
      interfaceNames([at([{ name: "eth0", rxBytesPerSec: 1, txBytesPerSec: 1 }])], []),
    ).toEqual([]);
    expect(interfaceNames([at(), at()], ["eth0"])).toEqual([]);
  });
  test("an interface missing from a list is idle; a sample without a list is unknown", () => {
    const listed = at([{ name: "eth0", rxBytesPerSec: 7, txBytesPerSec: 3 }]);
    expect(interfaceRate(listed, "eth0", "txBytesPerSec")).toBe(3);
    expect(interfaceRate(listed, "wg0", "rxBytesPerSec")).toBe(0);
    expect(interfaceRate(at(), "eth0", "rxBytesPerSec")).toBeNull();
  });
});

describe("reductions, history, confirmations and re-pin", () => {
  const detail = {
    id: "m",
    name: "gpu1",
    policyVersion: 13,
    services: [
      { name: "jupyter", protocol: "HTTP", port: 8888, publicRoute: true },
      { name: "tb", protocol: "HTTP", port: 6006, publicRoute: true },
    ],
    policy: {
      ssh: {
        enabled: true,
        portalCert: true,
        accountMap: [{ grantee: { type: "user", id: "u" }, accounts: ["root", "chen"] }],
        sharedServer: { enabled: true, groups: [] },
      },
      adminsAllowed: { tunnel: true, sshAccounts: [] },
      ownerAnyPort: true,
      signers: [],
    },
    reductions: [
      { id: "1", machineId: "m", kind: "disable_ssh", target: "", serverTime: "t", seq: 1 },
      { id: "2", machineId: "m", kind: "remove_service", target: "tb", serverTime: "t", seq: 2 },
      {
        id: "3",
        machineId: "m",
        kind: "unpublish_route",
        target: "jupyter",
        serverTime: "t",
        seq: 3,
      },
      {
        id: "4",
        machineId: "m",
        kind: "remove_grantee_account",
        target: "u:root",
        serverTime: "t",
        seq: 4,
      },
    ],
  } as unknown as MachineDetail;

  test("active reductions fold into the signed settings, as the daemon applies them", () => {
    const effective = effectivePolicy(detail);
    expect(effective.sshEnabled).toBe(false);
    expect(effective.portalCert).toBe(true);
    expect(effective.adminsTunnel).toBe(true);
    expect(effective.services.map((service) => [service.name, service.publicRoute])).toEqual([
      ["jupyter", false],
    ]);
    expect(effective.accountMap[0]!.accounts).toEqual(["chen"]);
    expect(effective.pending).toBe(true);
  });

  test("a version the machine key signed reads 本機重設", () => {
    const version: PolicyVersion = {
      version: 9,
      signedAt: "2026-11-29T00:00:00Z",
      signerName: null,
      signerDevice: null,
      source: "local_reset",
      summary: null,
      headHash: "K6lmR6R0pqK1wi5zZon_IQChEkQqrU7SucCEywUsSNw",
    };
    expect(signedBy(version)).toBe("本機重設");
    expect(
      signedBy({ ...version, source: "signed", signerName: "林小華", signerDevice: "MBP" }),
    ).toBe("林小華 用 MBP 簽署");
  });

  test("the account creation page shows the one fixed useradd", () => {
    expect(accountOperations("chen", "chen", ["docker", "gpu"])).toEqual([
      'useradd -m -s /bin/bash -c "HsuLab chen" -G docker,gpu chen',
    ]);
    expect(accountOperations("chen", "chen", [])[0]).toBe(
      'useradd -m -s /bin/bash -c "HsuLab chen" chen',
    );
  });

  test("confirmation states: expired by time, already_exists is a success", () => {
    const base = {
      id: "c",
      account: "chen",
      status: "pending" as const,
      code: null,
      expiresAt: "2026-11-29T12:02:00Z",
      resultAt: null,
    };
    expect(confirmationState(base, Date.parse("2026-11-29T12:01:00Z"))).toBe("pending");
    expect(confirmationState(base, Date.parse("2026-11-29T12:03:00Z"))).toBe("expired");
    expect(confirmationState({ ...base, status: "failed", code: "already_exists" })).toBe(
      "created",
    );
    expect(confirmationState({ ...base, status: "failed", code: "account_invalid" })).toBe(
      "failed",
    );
  });

  test("a 429 on the enrollment lookup says to wait, not that the code is wrong", () => {
    expect(previewState({ status: "error", httpStatus: 429 } as never, "PERSONAL")).toBe(
      "rate-limited",
    );
  });
});

describe("update pass 3: device links, chain roots and contract fields", () => {
  const pending: DeviceLinkRequest = {
    code: "K7QM3-XPDAB",
    label: "實驗室 iMac",
    words: [],
    publicKey: "AA",
    status: "PENDING",
    expiresAt: "2026-11-30T12:10:00Z",
    linkedAt: null,
    draft: null,
  };

  test("a link code reads as XXXX-XXXX whatever was typed", () => {
    expect(normalizeLinkCode("k7qm3xpdab")).toBe("K7QM3-XPDAB");
    expect(normalizeLinkCode("K7QM3-XPDAB")).toBe("K7QM3-XPDAB");
  });

  test("a pending link past its time reads as expired; linked and expired are final", () => {
    expect(linkState(pending, Date.parse("2026-11-30T12:00:00Z"))).toBe("pending");
    expect(linkState(pending, Date.parse("2026-11-30T12:11:00Z"))).toBe("expired");
    expect(linkState({ ...pending, status: "LINKED" })).toBe("linked");
    expect(linkState({ ...pending, status: "EXPIRED" })).toBe("expired");
  });

  test("the link review says where the computer goes, and roots an empty chain", () => {
    expect(describeDeviceLink("iMac", true, 1).rows[1]!.value).toContain("開啟這把 Passkey 的簽署");
    expect(describeDeviceLink("iMac", false, 3).rows[1]!.value).toBe("第 4 個");
    // One short title and one line; no 「位置 第一把」 row or warning paragraph (2026-12-02).
    const root = describeChainRoot();
    expect(root.sentence.map((phrase) => phrase.text).join("")).toBe("開啟簽署");
    expect(root.note).toBe("之後加入電腦或新裝置時，用這把 Passkey 核准。");
    expect([...root.rows, ...root.risks]).toEqual([]);
  });

  test("active reductions read as words", () => {
    expect(reductionLabel({ kind: "disable_ssh", target: "" })).toBe("關閉 SSH");
    expect(reductionLabel({ kind: "remove_service", target: "jupyter" })).toBe("移除服務 jupyter");
    expect(reductionLabel({ kind: "remove_grantee_account", target: "u-1:chen" })).toContain(
      "chen",
    );
  });

  test("activity names the device by its label", () => {
    const text = line({
      id: "a",
      at: "2026-11-30T00:00:00Z",
      kind: "SSH",
      person: "王小明",
      service: null,
      device: "sha256:00",
      deviceLabel: "MacBook Air",
      grantId: null,
      durationSec: 600,
      bytesIn: 0,
      bytesOut: 0,
    });
    expect(text).toBe("王小明 · SSH · 從 MacBook Air · 10 分鐘");
  });

  test("activity collapses repeats within five minutes into one row", () => {
    const session = (id: string, at: string, extra: Partial<Parameters<typeof line>[0]> = {}) => ({
      id,
      at,
      kind: "SSH",
      person: "王小明",
      service: null,
      device: "sha256:00",
      deviceLabel: "MacBook Air",
      grantId: null,
      durationSec: 60,
      bytesIn: 100,
      bytesOut: 0,
      ...extra,
    });
    const entries = collapseBursts([
      session("open", "2026-11-30T03:10:00Z", { durationSec: null }),
      session("a", "2026-11-30T03:08:00Z"),
      session("b", "2026-11-30T03:05:00Z"),
      session("c", "2026-11-30T03:01:00Z"),
      session("other", "2026-11-30T03:00:00Z", { person: "陳大文" }),
      session("late", "2026-11-30T02:00:00Z"),
    ]);
    expect(entries.map((entry) => [entry.event.id, entry.count])).toEqual([
      ["open", 1],
      ["a", 3],
      ["other", 1],
      ["late", 1],
    ]);
    expect(entries[1]).toMatchObject({
      firstAt: "2026-11-30T03:01:00Z",
      durationSec: 180,
      bytes: 300,
    });
  });
});

describe("signing lives with Passkey (2026-12-04)", () => {
  const ready = <T,>(value: T) => ({ status: "ready" as const, value, refreshing: false });
  const loading = { status: "loading" as const };
  const empty = ready({ keys: [] });
  const none = ready({ items: [] as never[] });
  const noRequests = ready([] as never[]);
  const key = (
    id: string,
    kind: string,
    credentialId: string | null = null,
    revokedAt: string | null = null,
  ) => ({ id, kind, credentialId, revokedAt }) as never;

  test("on with a signer; off and unused hides it", () => {
    expect(signingState(ready({ keys: [key("a", "PASSKEY")] }), loading, loading, loading)).toBe(
      "chain",
    );
    expect(signingState(empty, none, noRequests, noRequests)).toBeNull();
    expect(signingState(loading, none, noRequests, noRequests)).toBeNull();
  });

  test("off, but Connect was used: it asks to turn signing on", () => {
    const shared = ready({ items: [{ mine: false, permissions: ["VIEW"] }] as never[] });
    const requestOnly = ready({ items: [{ mine: false, permissions: [] }] as never[] });
    expect(signingState(empty, shared, noRequests, noRequests)).toBe("missing");
    expect(signingState(empty, requestOnly, noRequests, noRequests)).toBeNull();
    expect(signingState(empty, none, noRequests, ready([{}] as never[]))).toBe("missing");
    expect(signingState(empty, shared, loading, noRequests)).toBeNull();
  });

  test("a Passkey signs when its credential is an active chain key", () => {
    const chain = {
      keys: [
        key("p", "PASSKEY", "cred-1"),
        key("old", "PASSKEY", "cred-2", "t"),
        key("m", "MACHINE"),
        key("c", "CLI"),
      ],
    };
    const registered = [{ credentialId: "cred-1" }, { credentialId: "cred-2" }];
    expect(signerFor(chain, registered[0]!)?.id).toBe("p");
    expect(signerFor(chain, registered[1]!)).toBeUndefined();
    const ids = (passkeys: typeof registered | null) =>
      activeSigners(chain, passkeys).map((item) => (item as { id: string }).id);
    expect(ids(registered)).toEqual(["p", "c"]);
    expect(ids([])).toEqual(["c"]);
    expect(ids(null)).toEqual(["p", "c"]);
  });

  test("a removal needs a Passkey that stays, and says how to get one", () => {
    const [first, second] = [key("p", "PASSKEY", "cred-1"), key("q", "PASSKEY", "cred-2")];
    const others = [key("c", "CLI"), key("m", "MACHINE"), key("old", "PASSKEY", "cred-3", "t")];
    const both = [{ credentialId: "cred-1" }, { credentialId: "cred-2" }] as never[];
    expect(needsAnotherPasskey({ keys: [first, ...others] }, both, ["p"])).toBe(true);
    expect(needsAnotherPasskey({ keys: [first, ...others] }, both, ["c"])).toBe(false);
    expect(needsAnotherPasskey({ keys: [first, second] }, both, ["p"])).toBe(false);
    expect(needsAnotherPasskey({ keys: [first, second] }, both, ["p", "q"])).toBe(true);
    // A Passkey that was removed confirms nothing.
    expect(needsAnotherPasskey({ keys: [first, second] }, both.slice(0, 1), ["p"])).toBe(true);
    expect(ANOTHER_PASSKEY_FIRST).toContain("請先新增一把");
    expect(PASSKEY_STOP_WARNING).toContain("其他 Passkey 仍可開啟簽署");
  });

  test("a removed Passkey is listed until what it signed is stopped", () => {
    const keys = [
      key("p", "PASSKEY", "cred-1"),
      key("gone", "PASSKEY", "cred-2"),
      key("stopped", "PASSKEY", "cred-3", "t"),
      key("c", "CLI"),
    ];
    const registered = [{ credentialId: "cred-1" }] as never;
    const left = leftoverPasskeys({ keys }, registered) as unknown as { id: string }[];
    expect(left.map((item) => item.id)).toEqual(["gone"]);
  });

  test("the gate sets a Passkey up here when nothing signs or the account has none", () => {
    const [passkey, computer] = [{ kind: "PASSKEY" }, { kind: "CLI" }] as const;
    expect(gateStep({ keys: [passkey], passkeys: [1] })).toBe("ready");
    expect(gateStep({ keys: [], passkeys: [1] })).toBe("chain");
    expect(gateStep({ keys: [computer], passkeys: [] })).toBe("chain");
    expect(gateStep({ keys: [computer], passkeys: [1] })).toBe("passkey");
  });
});

describe("approval ceremony (v2)", () => {
  test("the grant reads as one sentence", () => {
    expect(grantSentence("王小明", "gpu1", ["VIEW", "SSH"])).toBe("王小明 可以用 SSH 登入 gpu1");
    expect(grantSentence("王小明", "gpu1", ["VIEW", "FORWARD"])).toBe(
      "王小明 可以使用 gpu1 的服務",
    );
    expect(grantSentence("王小明", "gpu1", ["VIEW"])).toBe("王小明 可以查看 gpu1");
  });

  test("the end time is short today and carries the date otherwise", () => {
    const now = new Date(2026, 10, 30, 16, 0).getTime();
    expect(untilLabel(new Date(2026, 10, 30, 20, 12).getTime(), now)).toBe("到 20:12");
    expect(untilLabel(new Date(2026, 11, 3, 9, 5).getTime(), now)).toBe("到 12/3 09:05");
    expect(untilLabel(null, now)).toBe("不會自動結束");
  });

  test("signing prompts say Passkey, never a device sensor", () => {
    const waiting = passkeyWaiting(false);
    expect(`${waiting.title}${waiting.hint}`).toContain("Passkey");
    expect(`${waiting.title}${waiting.hint}`).not.toMatch(/Touch ID|Face ID|Windows Hello|指紋/);
  });
});

describe("first run: no signing chain is a step, not an error", () => {
  const error = (httpStatus: number, code?: string, unreachable = false) =>
    ({ status: "error", message: "x", unreachable, httpStatus, code }) as const;

  test("the enrollment preview's states map truthfully", () => {
    expect(previewState({ status: "loading" }, null)).toBe("loading");
    expect(previewState(error(422, "no_signer_chain"), null)).toBe("needs-chain");
    // A code Connect does not find is read as null: never had, ended or used, it answers alike.
    expect(previewState({ status: "ready", value: null, refreshing: false }, null)).toBe(
      "not-found",
    );
    expect(previewState(error(422, "no_admin_signers"), "LAB")).toBe("no-admin-signers");
    expect(previewState(error(403, "admin_required"), "LAB")).toBe("lab-admin");
    expect(previewState(error(500, "internal", true), null)).toBe("failed");
  });

  test("a type that cannot be chosen says why and is not the end of the code", () => {
    for (const state of ["lab-admin", "no-admin-signers", "rate-limited", "failed"] as const)
      expect(kindRefused(state)).toBeTruthy();
    expect(kindRefused("not-found")).toBeNull();
  });

  test("a code's time left is counted on Connect's clock alone", () => {
    const issued = "2026-12-24T00:01:00Z";
    expect(lifeAt("2026-12-24T00:10:00Z", issued)).toBe(9 * 60_000 - 999);
    expect(lifeAt("2026-12-24T00:00:59Z", issued)).toBe(0);
    // Not said (Connect today): no time is shown, and none is made up.
    expect(lifeAt(undefined, issued)).toBeNull();
    expect(lifeAt("2026-12-24T00:10:00Z", undefined)).toBeNull();
    expect([540_000, 60_001, 60_000, 900, 0].map(lifeWords)).toEqual([
      "剩 9 分鐘",
      "剩 2 分鐘",
      "剩 60 秒",
      "剩 1 秒",
      "剩 0 秒",
    ]);
  });

  test("an approval refused because the code ended is told apart from every other refusal", () => {
    const refused = (status: number, code: string) => codeEnded(new ConnectError("", status, code));
    expect(refused(409, "enrollment_expired")).toBe(true);
    expect(refused(404, "not_found")).toBe(true);
    expect(refused(409, "enrollment_consumed")).toBe(false);
    expect(refused(422, "device_chain_seq_mismatch")).toBe(false);
    expect(codeEnded(new Error("offline"))).toBe(false);
  });

  test("the most recently used Passkey roots the chain", () => {
    const passkey = (id: string, createdAt: string, lastUsedAt: string | null) =>
      ({ id, createdAt, lastUsedAt }) as never;
    expect(
      rootCandidate([
        passkey("old", "2026-10-01T00:00:00Z", "2026-10-02T00:00:00Z"),
        passkey("used", "2026-09-01T00:00:00Z", "2026-11-29T00:00:00Z"),
        passkey("new", "2026-11-20T00:00:00Z", null),
      ])?.id,
    ).toBe("used");
    expect(rootCandidate([])).toBeUndefined();
  });

  test("only Passkeys Connect can verify sign or root a chain; a missing canSign counts as able", () => {
    const passkey = (id: string, canSign: boolean | undefined, lastUsedAt: string) =>
      ({ id, createdAt: "2026-09-01T00:00:00Z", lastUsedAt, canSign }) as never;
    const rsa = passkey("rsa", false, "2026-11-30T00:00:00Z");
    const ec = passkey("ec", true, "2026-11-01T00:00:00Z");
    const older = passkey("older", undefined, "2026-10-01T00:00:00Z");
    expect(rootCandidate([rsa, ec, older])?.id).toBe("ec");
    expect(rootCandidate([rsa, older])?.id).toBe("older");
    expect(rootCandidate([rsa])).toBeUndefined();
    expect(signingPasskeys([rsa, ec, older]).map((item: { id: string }) => item.id)).toEqual([
      "ec",
      "older",
    ]);
    expect(passkeyCanSign({ canSign: false })).toBe(false);
    expect(passkeyCanSign({})).toBe(true);
  });

  test("the add-a-Passkey step says why: none yet, or none that can sign", () => {
    expect(addPasskeyTitle(0)).toBe("先新增 Passkey");
    expect(addPasskeyTitle(1)).toBe("這把 Passkey 不支援簽署");
    expect(addPasskeyTitle(2)).toBe("你的 Passkey 都不支援簽署");
  });

  test("a Passkey that stopped signing never roots a chain again (2026-12-06)", () => {
    const passkey = (id: string, lastUsedAt: string, canSign = true) =>
      ({
        id,
        credentialId: `c-${id}`,
        createdAt: "2026-09-01T00:00:00Z",
        lastUsedAt,
        canSign,
      }) as never;
    const stopped = passkey("stopped", "2026-12-05T00:00:00Z");
    const fresh = passkey("fresh", "2026-12-01T00:00:00Z");
    const rsa = passkey("rsa", "2026-12-06T00:00:00Z", false);
    const retired = new Set(["c-stopped"]);
    expect(rootCandidate([stopped, fresh], retired)?.id).toBe("fresh");
    expect(rootCandidate([stopped], retired)).toBeUndefined();
    expect(unusable([stopped, rsa], retired)).toEqual({ unsupported: 1, retired: 1 });
    expect(addPasskeyTitle(0, 1)).toBe("這把 Passkey 已停止簽署");
    expect(addPasskeyTitle(1, 2)).toBe("你的 Passkey 都已停止簽署");
  });

  test("Connect's 409 for a stopped Passkey reads as what to do next", () => {
    expect(RETIRED_PASSKEY).toContain("新增一把 Passkey");
    expect(retiredRefusal(new ConnectError(RETIRED_PASSKEY, 409, "root_key_revoked"))).toBe(true);
  });
});
