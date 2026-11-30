import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import type {
  AccessRequest,
  DeletionPreview,
  MachineDetail,
  PolicyVersion,
} from "../src/features/connect/api/types";
import { removalLines, removedMessage } from "../src/features/connect/deletion/remove-machine";
import { describeGenesis } from "../src/features/connect/enroll/enroll-page";
import { left, presence } from "../src/features/connect/lib/format";
import {
  accountOperations,
  confirmationState,
} from "../src/features/connect/machines/account-confirm";
import { signedBy } from "../src/features/connect/machines/history";
import { kidWords, needsPin } from "../src/features/connect/machines/portal-key-pin";
import { effectivePolicy } from "../src/features/connect/machines/reductions";
import { toSlots } from "../src/features/connect/machines/usage";
import { requestStatus, requestTitle } from "../src/features/connect/requests/inbox";
import { SignFooter, SigningReview } from "../src/features/connect/signing/review";
import type { SignState } from "../src/features/connect/signing/use-signing";

const prepared = {
  input: {
    document: {},
    payload: "e30",
    challenge: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    challengeBytes: new Uint8Array(32),
  },
  chain: [],
  words: ["dab", "tasty", "verse", "shed", "open", "bunt"],
  review: {
    sentence: [
      { text: "讓 王小明 在 gpu1 上用 SSH 登入 " },
      { text: "root", strong: true },
      { text: " 帳號。" },
    ],
    rows: [{ label: "本機帳號", value: "root", tone: "warn" as const }],
    also: ["移除 gpu1 的 tensorboard 服務。"],
    risks: ["root：對方可以完全控制 gpu1，包括讀取所有人的檔案。"],
    from: 13,
    to: 14,
  },
};

describe("signing review", () => {
  test("risk block, sentence, details and fingerprint come from the review", () => {
    const html = renderToStaticMarkup(
      <SigningReview
        state={{ phase: "ready", prepared }}
        fingerprint={prepared.words}
        machine="gpu1"
        onRetry={() => undefined}
      />,
    );
    expect(html).toContain("v13 → v14");
    expect(html).toContain('aria-label="需要注意"');
    expect(html).toContain("<strong");
    expect(html).toContain("同一版也包含");
    expect(html).toContain("dab tasty verse shed open bunt");
  });

  test("a 409 re-review explains the new version and marks new lines", () => {
    const state: SignState = {
      phase: "ready",
      prepared,
      note: "conflict",
      fresh: new Set(["移除 gpu1 的 tensorboard 服務。"]),
    };
    const html = renderToStaticMarkup(
      <SigningReview state={state} fingerprint={[]} machine="gpu1" onRetry={() => undefined} />,
    );
    expect(html).toContain("gpu1 的設定剛被更新（v13）");
    expect(html).toContain("新</span>");
  });

  test("cancelling the passkey says nothing changed, quietly", () => {
    const html = renderToStaticMarkup(
      <SigningReview
        state={{ phase: "ready", prepared, note: "cancelled" }}
        fingerprint={[]}
        machine="gpu1"
        onRetry={() => undefined}
      />,
    );
    expect(html).toContain("已取消，沒有任何變更。");
    expect(html).not.toContain('role="alert"');
  });

  test("a key outside the chain links to 簽名裝置", () => {
    const html = renderToStaticMarkup(
      <SigningReview
        state={{
          phase: "error",
          prepared,
          message: "這把 Passkey 還不是簽名裝置。",
          notInChain: true,
        }}
        fingerprint={[]}
        machine="gpu1"
        onRetry={() => undefined}
      />,
    );
    expect(html).toContain('href="/security/signing"');
  });

  test("the button names each step; it is only enabled when ready", () => {
    const waiting = renderToStaticMarkup(
      <SignFooter
        state={{ phase: "waiting", prepared }}
        onBack={() => undefined}
        onSign={() => undefined}
      />,
    );
    expect(waiting).toContain("等待 Passkey…");
    expect(waiting).toContain("disabled");
    const ready = renderToStaticMarkup(
      <SignFooter
        state={{ phase: "ready", prepared }}
        onBack={() => undefined}
        onSign={() => undefined}
      />,
    );
    expect(ready).toContain("簽署並生效");
    expect(ready).toContain("Touch ID");
  });

  test("a second document in the same review asks for its own click", () => {
    const withLink = {
      ...prepared,
      more: [{ input: prepared.input, label: "再簽一次：機器連結" }],
    };
    const signed = [{ payload: "e30", signatures: [] }];
    const state: SignState = { phase: "ready", prepared: withLink, note: "next", signed };
    const footer = renderToStaticMarkup(
      <SignFooter state={state} onBack={() => undefined} onSign={() => undefined} />,
    );
    expect(footer).toContain("再簽一次：機器連結");
    const review = renderToStaticMarkup(
      <SigningReview state={state} fingerprint={[]} machine="gpu3" onRetry={() => undefined} />,
    );
    expect(review).toContain("一次只能簽一份");
  });

  test("a version the machine has not acknowledged says 已簽署, not 已生效", () => {
    const sent = renderToStaticMarkup(
      <SignFooter
        state={{ phase: "done", prepared, applied: { version: 14, applied: "sent" } }}
        onBack={() => undefined}
        onSign={() => undefined}
      />,
    );
    expect(sent).toContain("已簽署");
    const applied = renderToStaticMarkup(
      <SignFooter
        state={{ phase: "done", prepared, applied: { version: 14, applied: "machine" } }}
        onBack={() => undefined}
        onSign={() => undefined}
      />,
    );
    expect(applied).toContain("已生效");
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
    openSessions: 2,
  };

  test("accounts stay listed under 保留 unless chosen", () => {
    const lines = removalLines({ name: "gpu1", online: true }, preview, false, true);
    expect(lines.removed).toEqual([
      "機器 gpu1，hsulabd 停止並解除安裝",
      "公開路由 jupyter.hsulab.net，立即停止",
      "1 項存取，2 個連線會中斷",
    ]);
    expect(lines.kept[0]).toContain("2 個本機帳號與家目錄（共 3.00 GiB）");
  });

  test("choosing them moves them to 一起刪除", () => {
    const lines = removalLines({ name: "gpu1", online: true }, preview, true, true);
    expect(lines.removed.at(-1)).toContain("本機帳號與家目錄");
    expect(lines.kept).toEqual([]);
  });

  test("the toast after removal says what happened to the accounts", () => {
    expect(removedMessage("gpu1", null)).toEqual({ ok: true, text: "已移除 gpu1" });
    expect(removedMessage("gpu1", { state: "queued", expiresAt: "x" }).text).toContain(
      "上線後刪除",
    );
    const failed = removedMessage("gpu1", { state: "failed", code: "expired" });
    expect(failed.ok).toBe(false);
    expect(failed.text).toContain("24 小時內沒有連線");
  });

  test("a non-signer is told why, offline machines say when it happens", () => {
    const lines = removalLines({ name: "gpu1", online: false }, preview, false, false);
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
    requester: { id: "u", username: "xiaoming", name: "王小明" },
    machineName: "gpu1",
  };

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

  test("a lab genesis names every signer and warns about them", () => {
    const admins = [
      { userId: "a", name: "林小華", chainRootKeyId: "sha256:01" },
      { userId: "b", name: "李老師", chainRootKeyId: "sha256:02" },
    ];
    const review = describeGenesis(
      { kind: "LAB", ssh: {}, adminsAllowed: { tunnel: false } },
      "gpu3",
      admins,
    );
    expect(review.rows.find((row) => row.label === "簽署者")?.value).toBe("林小華、李老師");
    expect(review.risks[0]).toContain("林小華、李老師 都可以為 gpu3 簽署變更");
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

  test("re-pin lists only machines that need it and that the person can sign for", () => {
    const machines = [
      { name: "a", kind: "PERSONAL", mine: true, portalKeyPin: { needed: true } },
      { name: "b", kind: "PERSONAL", mine: true, portalKeyPin: { needed: false } },
      { name: "c", kind: "LAB", mine: false, canSign: false, portalKeyPin: { needed: true } },
      { name: "d", kind: "LAB", mine: false, portalKeyPin: { needed: true } },
    ] as never[];
    expect(
      needsPin(machines, { id: "u", username: "u", isAdmin: true }).map(
        (m: { name: string }) => m.name,
      ),
    ).toEqual(["a", "d"]);
    expect(kidWords(`sha256:${"00".repeat(32)}`).split(" ")).toHaveLength(6);
  });
});
