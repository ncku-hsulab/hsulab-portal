import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  appliedState,
  approveAccountConfirmation,
  approveEnrollment,
  awaitAccountRemoval,
  cancelCommand,
  createChainRoot,
  deleteMachine,
  getDeviceChain,
  getDeviceLinkRequest,
  linkPendingDevice,
  getMachine,
  getPolicyDraft,
  getRequest,
  getRevocationTemplates,
  denyRequest,
  undoDenyRequest,
  listRequests,
  listMachines,
  listPolicyVersions,
  previewEnrollment,
  reduceAccess,
  searchPeople,
  setAutoUpdate,
  setServiceMount,
  createPendingPasskeyLink,
  getDeviceLinkRequest,
  listPendingLinks,
  resetChain,
} from "../src/features/connect/api/client";
import { authTime, isRecent } from "../src/features/connect/lib/recent-verification";
import { createSseParser } from "../src/features/connect/api/live";
import { ConnectError, connectRequest } from "../src/features/connect/api/request";
import { createTokenCache, setTokenSource } from "../src/features/connect/api/token";
import { isSessionEnded } from "../src/lib/query-client";
import { connectPath, parentView, parseConnectView } from "../src/features/connect/views";
import { chainEnded, rootChain } from "../src/features/connect/signing-devices/chain-bootstrap";

/*
 * Connect is mocked at fetch: every call below goes through the real client code, so these
 * check the token, error and parsing rules the pages rely on.
 */

type Call = { url: string; init: RequestInit };
let calls: Call[] = [];
let answers: (() => Response)[] = [];
const realFetch = globalThis.fetch;

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });

beforeEach(() => {
  calls = [];
  answers = [];
  let issued = 0;
  setTokenSource(async () => ({
    accessToken: `token-${++issued}`,
    expiresAt: Date.now() + 300_000,
  }));
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    calls.push({ url: String(input), init });
    const next = answers.shift();
    if (!next) throw new TypeError("network down");
    return next();
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

const machine = {
  id: "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10",
  name: "gpu1",
  kind: "LAB",
  hostname: null,
  os: "Ubuntu 24.04",
  arch: "x86_64",
  daemonVersion: "0.9.3",
  online: true,
  transport: "quic",
  lastOnlineAt: null,
  policyVersion: 13,
  mine: true,
  permissions: [],
};

describe("a revoked signer", () => {
  const draft = {
    machineId: machine.id,
    version: 3,
    prevHash: "x",
    payload: "e30",
    challenge: "c",
  };

  test("the draft says so; an older Connect says nothing", async () => {
    answers.push(
      () => json(200, { ...draft, signerRevoked: true }),
      () => json(200, draft),
    );
    expect((await getPolicyDraft(machine.id, "mesh")).signerRevoked).toBe(true);
    expect((await getPolicyDraft(machine.id, "mesh")).signerRevoked).toBe(false);
  });

  test("the preview names the machines that stop, for the choice made; an older Connect none", async () => {
    const connections = [{ machineId: machine.id, name: "gpu1" }];
    answers.push(
      () => json(200, { documents: [], connections }),
      () => json(200, { documents: [] }),
    );
    expect((await getRevocationTemplates("key", true)).connections).toEqual(connections);
    expect(calls[0]!.url).toEndWith("/revoke-preview?alsoRemoveApproved=true");
    expect((await getRevocationTemplates("key", false)).connections).toEqual([]);
  });
});

describe("Connect requests", () => {
  test("send the bearer in the header only, never cookies", async () => {
    answers.push(() => json(200, { items: [machine] }));
    const result = await listMachines("mine");
    expect(result.items[0]!.name).toBe("gpu1");
    expect(result.relayHealthy).toBe(true);
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer token-1");
    expect(calls[0]!.init.credentials).toBe("omit");
    expect(calls[0]!.url).toEndWith("/api/v1/machines?scope=mine");
  });

  test("a 401 refreshes the token once and retries", async () => {
    answers.push(() => json(401, { code: "unauthorized" }));
    answers.push(() => json(200, { items: [] }));
    await listMachines("mine");
    expect(calls).toHaveLength(2);
    expect((calls[1]!.init.headers as Record<string, string>).Authorization).toBe("Bearer token-2");
  });

  test("a repeated 401 fails as a Connect error that does not end the Portal session", async () => {
    answers.push(
      () => json(401, {}),
      () => json(401, {}),
    );
    const failure = await connectRequest("/machines").catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(ConnectError);
    expect((failure as ConnectError).httpStatus).toBe(401);
    // Portal's query cache signs out on `status: 401`; Connect errors must not look like that.
    expect(isSessionEnded(failure)).toBe(false);
  });

  test("network errors and 5xx are 'unreachable', 4xx are not", async () => {
    const down = await connectRequest("/machines").catch((error: unknown) => error);
    expect((down as ConnectError).unreachable).toBe(true);
    answers.push(() => json(503, {}));
    const busy = await connectRequest("/machines").catch((error: unknown) => error);
    expect((busy as ConnectError).unreachable).toBe(true);
    answers.push(() => json(403, { code: "not_a_signer" }));
    const denied = await connectRequest("/machines").catch((error: unknown) => error);
    expect((denied as ConnectError).unreachable).toBe(false);
    expect((denied as ConnectError).message).toBe("只有擁有者或簽署者可以變更。");
  });

  test("409 keeps the current head for the re-sign flow", async () => {
    answers.push(() => json(409, { code: "policy_version_conflict", currentVersion: 14 }));
    const failure = (await connectRequest("/machines/x/policy", { method: "POST", body: {} }).catch(
      (error: unknown) => error,
    )) as ConnectError;
    expect(failure.httpStatus).toBe(409);
    expect(failure.problem.currentVersion).toBe(14);
  });

  test("拒絕 carries undoUntil; 復原 answers the Connect c68f726 codes", async () => {
    const base = {
      id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e51",
      machineId: "11111111-2222-4333-8444-555555555555",
      requesterUserId: "u",
      permissions: ["VIEW"],
      sshAccounts: [],
      durationSec: 14400,
      reason: "r",
      expiresAt: "2026-12-01T00:00:00Z",
      grantId: null,
      createdAt: "2026-11-30T00:00:00Z",
    };
    answers.push(() =>
      json(200, {
        ...base,
        status: "DENIED",
        decidedAt: "2026-11-30T01:00:00Z",
        undoUntil: "2026-11-30T01:00:10Z",
      }),
    );
    const denied = await denyRequest(base.id);
    expect(denied.request.status).toBe("DENIED");
    expect(denied.undoUntil).toBe("2026-11-30T01:00:10Z");

    answers.push(() => json(200, { ...base, status: "PENDING", decidedAt: null, undoUntil: null }));
    expect((await undoDenyRequest(base.id)).status).toBe("PENDING");

    for (const [status, code] of [
      [409, "undo_expired"],
      [409, "request_not_denied"],
      [403, "not_the_decider"],
    ] as const) {
      answers.push(() => json(status, { code }));
      const failure = (await undoDenyRequest(base.id).catch(
        (error: unknown) => error,
      )) as ConnectError;
      expect(failure.httpStatus).toBe(status);
      expect(failure.code).toBe(code);
    }
  });

  test("429 carries Retry-After", async () => {
    answers.push(() => json(429, { code: "rate_limited" }, { "Retry-After": "7" }));
    const failure = (await connectRequest("/requests").catch(
      (error: unknown) => error,
    )) as ConnectError;
    expect(failure.retryAfter).toBe(7);
  });

  test("malformed responses are refused at the boundary", async () => {
    answers.push(() => json(200, { items: [{ ...machine, online: "yes" }] }));
    await expect(listMachines("mine")).rejects.toThrow("無法讀取 HsuLab Connect 的回應");
  });

  test("the draft passes the server's chains through", async () => {
    answers.push(() =>
      json(200, {
        machineId: machine.id,
        version: 14,
        prevHash: "abc",
        payload: "e30",
        challenge: "x",
        signers: [],
        chains: [{ links: [] }],
      }),
    );
    const draft = await getPolicyDraft(machine.id);
    expect(draft.chains).toEqual([{ links: [] }]);
  });

  test("one request is found in the caller's lists", async () => {
    const request = {
      id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e51",
      machineId: machine.id,
      requesterUserId: "u",
      permissions: ["VIEW", "SSH"],
      sshAccounts: [],
      durationSec: 14400,
      reason: "r",
      status: "PENDING",
      expiresAt: "2026-12-01T00:00:00Z",
      decidedAt: null,
      grantId: null,
      createdAt: "2026-11-30T00:00:00Z",
    };
    answers.push(
      () => json(200, { items: [] }),
      () => json(200, { items: [request] }),
    );
    const found = await getRequest(request.id);
    expect(found?.incoming).toBe(false);
    expect(found?.request.reason).toBe("r");
  });

  test("requests carry the requester's device key and the grant end (BE-1)", async () => {
    const requesterDevice = {
      keyId: `sha256:${"66".repeat(32)}`,
      publicKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      words: "gut jolt salsa tiara uncle rice",
      label: "ThinkPad X1",
    };
    const base = {
      id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e52",
      machineId: machine.id,
      requesterUserId: "u",
      permissions: ["VIEW"],
      sshAccounts: [],
      durationSec: 14400,
      reason: "r",
      status: "APPROVED",
      expiresAt: "2026-12-01T00:00:00Z",
      decidedAt: "2026-11-30T01:00:00Z",
      grantId: "g",
      createdAt: "2026-11-30T00:00:00Z",
    };
    answers.push(() =>
      json(200, {
        items: [
          { ...base, requesterDevice, grantEndsAt: "2026-11-30T05:00:00Z" },
          { ...base, id: "x", requesterDevice: null, grantEndsAt: null },
        ],
      }),
    );
    const [approved, removed] = await listRequests("incoming");
    expect(approved?.requesterDevice).toEqual(requesterDevice);
    expect(approved?.grantEndsAt).toBe("2026-11-30T05:00:00Z");
    expect(removed?.requesterDevice).toBeNull();
    expect(removed?.grantEndsAt).toBeNull();

    // A device without its public key cannot be checked, so the response is refused.
    answers.push(() =>
      json(200, { items: [{ ...base, requesterDevice: { keyId: "k", label: "x" } }] }),
    );
    await expect(listRequests("incoming")).rejects.toThrow("無法讀取 HsuLab Connect 的回應");
  });
});

describe("token cache", () => {
  test("reuses a token until 60 s before expiry", async () => {
    let now = 0;
    let issued = 0;
    const cache = createTokenCache(
      async () => ({ accessToken: `t${++issued}`, expiresAt: 300_000 }),
      () => now,
    );
    expect((await cache.get()).accessToken).toBe("t1");
    now = 200_000;
    expect((await cache.get()).accessToken).toBe("t1");
    now = 250_000;
    expect((await cache.get()).accessToken).toBe("t2");
  });

  test("concurrent callers share one exchange", async () => {
    let issued = 0;
    const cache = createTokenCache(async () => ({
      accessToken: `t${++issued}`,
      expiresAt: Date.now() + 300_000,
    }));
    const [a, b] = await Promise.all([cache.get(), cache.get()]);
    expect(a.accessToken).toBe(b.accessToken);
    expect(issued).toBe(1);
  });
});

describe("live stream parser", () => {
  test("joins chunks, multi-line data, ids and comments", () => {
    const push = createSseParser();
    expect(push(': keepalive\nid: 4\ndata: {"a"')).toEqual([]);
    expect(push(":1}\n\nevent: sample\ndata: x\ndata: y\r\n\r\n")).toEqual([
      { id: "4", event: "message", data: '{"a":1}' },
      { id: "4", event: "sample", data: "x\ny" },
    ]);
  });
});

describe("Connect URLs", () => {
  const cases = [
    "/connect",
    "/connect/services",
    "/connect/add",
    "/connect/requests",
    "/connect/requests/sent",
    "/connect/requests/c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e51",
    "/connect/m/gpu1",
    "/connect/m/gpu1/services",
    "/connect/m/gpu1/services/jupyter",
    "/connect/m/gpu1/access/history",
    "/connect/m/gpu1/settings",
    "/connect/m/gpu1/accounts/confirm/c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e51",
  ];
  test("parse and print round-trip", () => {
    for (const path of cases) expect(connectPath(parseConnectView(path))).toBe(path);
  });
  test("the console has the lab-wide list and the machines' pages", () => {
    for (const path of ["/admin/connect", "/admin/connect/m/gpu1", "/admin/connect/m/gpu1/ssh"])
      expect(connectPath(parseConnectView(path, "", "/admin/connect"), "/admin/connect")).toBe(
        path,
      );
    expect(parseConnectView("/admin/connect/requests", "", "/admin/connect")).toEqual({
      name: "machines",
      scope: "all",
    });
    // The workspace has no 「全部」: its old path opens the person's own machines.
    expect(parseConnectView("/connect/all")).toEqual({ name: "machines", scope: "mine" });
    expect(connectPath({ name: "machines", scope: "all" })).toBe("/admin/connect");
  });
  test("enroll keeps the code from the QR link", () => {
    const view = parseConnectView("/connect/enroll", "?code=WDJB-MJHT");
    expect(view).toEqual({ name: "enroll", code: "WDJB-MJHT" });
  });
  test("bad machine names fall back to the list", () => {
    expect(parseConnectView("/connect/m/Not_A_Label")).toEqual({ name: "machines", scope: "mine" });
  });
  test("sub-pages go back to the overview, history to access", () => {
    expect(parentView({ name: "machine", machine: "gpu1", page: "ssh" })).toEqual({
      name: "machine",
      machine: "gpu1",
      page: "overview",
    });
    expect(parentView({ name: "machine", machine: "gpu1", page: "history" }).name).toBe("machine");
    expect(
      parentView({ name: "machine", machine: "gpu1", page: "service", service: "jupyter" }),
    ).toEqual({ name: "machine", machine: "gpu1", page: "services" });
  });
});

const detail = {
  ...machine,
  capabilities: ["view_all", "reduce", "sign", "approve", "handover"],
  authority: { type: "user", userId: "u" },
  pendingAuthorityChange: null,
  addresses: [],
  sshLogins: [],
  adminAccess: null,
  services: [],
  grants: [],
  policy: null,
  appliedPolicyVersion: 12,
  relayHealthy: false,
  networkRxBytesPerSec: null,
  networkTxBytesPerSec: null,
  grantId: "owner",
  routeHealth: [{ routeId: "r", health: "SERVICE_DOWN", reportedAt: "2026-11-29T00:00:00Z" }],
};

describe("final contract paths (openapi.yaml)", () => {
  const sent = (index = 0) => ({
    url: calls[index]!.url.replace(/^.*\/api\/v1/, ""),
    method: calls[index]!.init.method ?? "GET",
    body: calls[index]!.init.body ? JSON.parse(String(calls[index]!.init.body)) : undefined,
  });

  test("signing UX: a Passkey request, the open requests, and a Passkey-rooted reset", async () => {
    const passkey = { label: "iCloud 鑰匙圈", publicKey: "cose", credentialId: "cred" };
    answers.push(() =>
      json(201, { code: "ABCD-EFGH", words: ["a", "b"], expiresAt: "2026-12-03T10:00:00Z" }),
    );
    expect((await createPendingPasskeyLink(passkey)).code).toBe("ABCD-EFGH");
    expect(sent(0)).toEqual({
      url: "/device-keys/pending",
      method: "POST",
      body: { kind: "PASSKEY", ...passkey },
    });
    answers.push(() =>
      json(200, {
        items: [
          {
            code: "K7QM-3XPD",
            kind: "CLI",
            label: "laptop",
            keyId: "sha256:00",
            words: ["a"],
            expiresAt: "t",
          },
        ],
      }),
    );
    const open = await listPendingLinks();
    expect(open[0]).toMatchObject({ code: "K7QM-3XPD", kind: "CLI", keyId: "sha256:00" });
    expect(sent(1)).toMatchObject({ url: "/device-link-requests", method: "GET" });
    // A request without `kind` (an older Connect) is a computer's.
    answers.push(() =>
      json(200, {
        code: "K7QM-3XPD",
        label: "laptop",
        words: [],
        publicKey: "pk",
        status: "LINKED",
        expiresAt: "t",
      }),
    );
    expect((await getDeviceLinkRequest("K7QM-3XPD")).kind).toBe("CLI");
    const chainRoot = { payload: "p", signatures: [] };
    answers.push(() =>
      json(201, {
        id: "k",
        kind: "PASSKEY",
        label: "Passkey",
        chainSeq: 0,
        publicKey: "cose",
        createdAt: "t",
      }),
    );
    await resetChain({ chainRoot });
    expect(sent(3)).toEqual({ url: "/device-keys/reset", method: "POST", body: { chainRoot } });
  });

  test("machine detail reads the T-B2 fields", async () => {
    answers.push(() => json(200, detail));
    const read = await getMachine(machine.id);
    expect(read.relayHealthy).toBe(false);
    expect(read.appliedPolicyVersion).toBe(12);
    expect(read.grantId).toBe("owner");
    expect(read.policy).toBeNull();
    expect(read.routeHealth[0]!.health).toBe("SERVICE_DOWN");
  });

  test("reductions are an unsigned POST with kind and target", async () => {
    answers.push(() =>
      json(201, {
        id: "r1",
        machineId: machine.id,
        kind: "remove_service",
        target: "jupyter",
        serverTime: "2026-11-29T12:00:00Z",
        seq: 9,
      }),
    );
    const reduction = await reduceAccess(machine.id, "remove_service", "jupyter");
    expect(sent()).toEqual({
      url: `/machines/${machine.id}/reductions`,
      method: "POST",
      body: { kind: "remove_service", target: "jupyter" },
    });
    expect(reduction.seq).toBe(9);
    answers.push(() =>
      json(201, {
        id: "r2",
        machineId: machine.id,
        kind: "disable_ssh",
        target: "",
        serverTime: "t",
        seq: 10,
      }),
    );
    await reduceAccess(machine.id, "disable_ssh");
    expect(sent(1).body).toEqual({ kind: "disable_ssh" });
  });

  test("settings PATCH, mounts PUT, people, history, cancel", async () => {
    answers.push(
      () => json(200, { autoUpdate: false }),
      () => json(200, { machineId: machine.id, service: "jupyter", enabled: false }),
      () =>
        json(200, {
          items: [
            { id: "u", username: "chen", name: "陳同學", avatar: null, chainRootKeyId: null },
          ],
        }),
      () =>
        json(200, {
          items: [
            { version: 9, signedAt: "2026-11-29T00:00:00Z", source: "local_reset", headHash: "h" },
          ],
        }),
      () => json(200, { id: "c", canceled: true }),
    );
    await setAutoUpdate(machine.id, false);
    await setServiceMount(machine.id, "jupyter", false);
    const people = await searchPeople("chen");
    const history = await listPolicyVersions(machine.id);
    const cancel = await cancelCommand(machine.id, "c");
    expect(sent(0)).toMatchObject({ url: `/machines/${machine.id}/settings`, method: "PATCH" });
    expect(sent(1)).toEqual({
      url: `/me/mounts/${machine.id}/jupyter`,
      method: "PUT",
      body: { enabled: false },
    });
    expect(sent(2).url).toBe("/people?q=chen&include=roles");
    expect(people.people[0]!.chainRootKeyId).toBeNull();
    expect(sent(3).url).toBe(`/machines/${machine.id}/policy/history`);
    expect(history[0]!.source).toBe("local_reset");
    expect(cancel.canceled).toBe(true);
  });

  test("the chain comes once, with its user and root; each key with its proof length", async () => {
    answers.push(() =>
      json(200, {
        userId: "u",
        chainRootKeyId: "sha256:00",
        links: [{ payload: "e30", signatures: [] }],
        items: [
          {
            id: "k",
            kind: "PASSKEY",
            label: "iCloud",
            chainSeq: 1,
            publicKey: "AA",
            credentialId: "cred",
            createdAt: "2026-11-29T00:00:00Z",
            proofLength: 1,
          },
        ],
      }),
    );
    const chain = await getDeviceChain();
    expect(chain.chainRootKeyId).toBe("sha256:00");
    expect(chain.keys[0]!.credentialId).toBe("cred");
    expect(chain.links).toEqual([{ payload: "e30", signatures: [] }]);
    expect(chain.keys[0]!.proofLength).toBe(1);
  });

  test("by-code asks for the chosen kind", async () => {
    answers.push(() =>
      json(200, {
        machineId: machine.id,
        name: "gpu3",
        kind: "LAB",
        joinTokenFixesKind: false,
        signers: [{ userId: "u", name: "林小華", chainRootKeyId: "sha256:00" }],
        signerChainFingerprint: "sha256:ff",
        signerChainWords: "a b c d e f",
        approvalDraft: { payload: "e30", challenge: "x" },
      }),
    );
    const preview = await previewEnrollment("WDJB-MJHT", "LAB");
    expect(sent().url).toBe("/enrollments/by-code/WDJB-MJHT?kind=LAB");
    expect(preview.signers[0]!.name).toBe("林小華");
  });

  test("T-B6 fields: owner, signer, pending count, repin, service view, labels", async () => {
    answers.push(() =>
      json(200, {
        ...detail,
        ownerName: "李老師",
        canSign: true,
        pendingRequestCount: 2,
        myGrantExpiresAt: null,
        services: [
          {
            name: "jupyter",
            protocol: "HTTP",
            port: 8888,
            publicRoute: true,
            routes: [{ routeId: "r", host: "jupyter.hsulab.net" }],
            users: 3,
            mounted: null,
          },
        ],
        reductions: [
          {
            id: "x",
            machineId: machine.id,
            kind: "disable_ssh",
            serverTime: "2026-11-29T12:00:00Z",
            seq: 1,
          },
        ],
      }),
    );
    const read = await getMachine(machine.id);
    expect(read.ownerName).toBe("李老師");
    expect(read.canSign).toBe(true);
    expect(read.pendingRequestCount).toBe(2);
    expect(read.services[0]).toMatchObject({ users: 3, mounted: null });
    expect(read.services[0]!.routes[0]!.host).toBe("jupyter.hsulab.net");
    expect(read.reductions[0]!.kind).toBe("disable_ssh");
  });

  test("removal options and the tombstone flag travel with the delete", async () => {
    answers.push(() =>
      json(200, {
        machineId: machine.id,
        removedRoutes: 0,
        revokedGrants: 1,
        accountsQueued: true,
      }),
    );
    const result = await deleteMachine(machine.id, "gpu1", {
      accountRemovalId: "r",
      accounts: "queue",
    });
    expect(sent()).toEqual({
      url: `/machines/${machine.id}/delete`,
      method: "POST",
      body: { confirmName: "gpu1", accountRemovalId: "r", accounts: "queue" },
    });
    expect(result.accountsQueued).toBe(true);
  });

  test("enrollment approval is one envelope under `approval`", async () => {
    answers.push(() =>
      json(201, {
        ...detail,
        machineId: machine.id,
        machineWords: "a b c d e f",
        signers: [],
        signerChainFingerprint: "sha256:00",
        signerChainWords: "a b c d e f",
      }),
    );
    const approval = { payload: "e30", signatures: [] };
    await approveEnrollment(machine.id, { userCode: "WDJB-MJHT", kind: "PERSONAL", approval });
    expect(sent().body).toEqual({ userCode: "WDJB-MJHT", kind: "PERSONAL", approval });
  });

  test("pending device links: status, draft, and the link with its passkey root", async () => {
    const draft = {
      payload: "e30",
      challenge: "x",
      chainSeq: 1,
      prevHash: "",
      userId: "u",
      emptyChain: true,
    };
    answers.push(() =>
      json(200, {
        code: "K7QM-3XPD",
        label: "iMac",
        words: ["a", "b", "c", "d", "e", "f"],
        publicKey: "AA",
        status: "PENDING",
        expiresAt: "2026-11-30T12:10:00Z",
        draft,
      }),
    );
    const request = await getDeviceLinkRequest("K7QM-3XPD");
    expect(sent().url).toBe("/device-link-requests/K7QM-3XPD");
    expect(request.draft).toEqual(draft);
    expect(request.linkedAt).toBeNull();
    answers.push(() =>
      json(200, {
        code: "K7QM-3XPD",
        label: "iMac",
        words: [],
        publicKey: "AA",
        status: "LINKED",
        expiresAt: "2026-11-30T12:10:00Z",
        linkedAt: "2026-11-30T12:02:00Z",
      }),
    );
    expect((await getDeviceLinkRequest("K7QM-3XPD")).draft).toBeNull();
    const key = {
      id: "k",
      kind: "CLI",
      label: "iMac",
      chainSeq: 1,
      publicKey: "AA",
      createdAt: "2026-11-30T12:02:00Z",
    };
    answers.push(
      () => json(201, key),
      () => json(201, { ...key, kind: "PASSKEY", chainSeq: 0 }),
    );
    const link = { payload: "e30", signatures: [] };
    await linkPendingDevice("K7QM-3XPD", link, { credentialId: "c", publicKey: "p" });
    expect(sent(2)).toEqual({
      url: "/device-keys/pending/K7QM-3XPD/link",
      method: "POST",
      body: { link, passkeyRoot: { credentialId: "c", publicKey: "p" } },
    });
    await createChainRoot(link);
    expect(sent(3)).toEqual({ url: "/device-keys", method: "POST", body: { chainRoot: link } });
  });

  test("a removal is polled until the daemon reports", async () => {
    const status = (value: string) => () =>
      json(200, {
        removalId: "r",
        documentHash: "h",
        status: value,
        errorCode: null,
        queuedAt: "2026-11-29T12:00:00Z",
        expiresAt: "2026-11-30T12:00:00Z",
        resultAt: null,
      });
    answers.push(status("queued"), status("queued"), status("succeeded"));
    const result = await awaitAccountRemoval(machine.id, "r", { intervalMs: 0 });
    expect(result.status).toBe("succeeded");
    expect(calls).toHaveLength(3);
    expect(sent().url).toBe(`/machines/${machine.id}/account-removals/r`);
  });

  test("approving an account creation is a bare POST to …/{cid}/approve", async () => {
    answers.push(() =>
      json(202, { id: "c", status: "approved", expiresAt: "2026-11-29T12:02:00Z", online: true }),
    );
    const approved = await approveAccountConfirmation(machine.id, "c");
    expect(sent()).toEqual({
      url: `/machines/${machine.id}/account-confirmations/c/approve`,
      method: "POST",
      body: undefined,
    });
    expect(approved.status).toBe("approved");
  });

  test("已生效 follows the daemon's acknowledgement, not the upload: one read", async () => {
    answers.push(() => json(200, { ...detail, appliedPolicyVersion: 14 }));
    expect(await appliedState(machine.id, 14)).toEqual({
      version: 14,
      applied: "machine",
      machineId: machine.id,
    });
    answers.push(() => json(200, { ...detail, online: false }));
    expect((await appliedState(machine.id, 15)).applied).toBe("queued");
    answers.push(() => json(200, { ...detail, appliedPolicyVersion: 13 }));
    expect((await appliedState(machine.id, 15)).applied).toBe("sent");
    expect(calls).toHaveLength(3);
  });
});

describe("recent verification", () => {
  const token = (claims: object) =>
    `h.${btoa(JSON.stringify(claims)).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_")}.s`;
  test("reads auth_time and uses the shared recent sign-in window as it is", () => {
    const now = Date.parse("2026-11-29T12:00:00Z");
    expect(authTime(token({ auth_time: 100 }))).toBe(100);
    expect(authTime("not-a-jwt")).toBeNull();
    expect(isRecent(token({ auth_time: now / 1000 - 120 }), now)).toBe(true);
    // The shared ten-minute window (packages/recent-sign-in.ts), with no margin of the dashboard's own.
    expect(isRecent(token({ auth_time: now / 1000 - 599 }), now)).toBe(true);
    expect(isRecent(token({ auth_time: now / 1000 - 601 }), now)).toBe(false);
    expect(isRecent(token({}), now)).toBe(false);
  });
});

// 2026-12-04: a person revoked their last Passkey, so every signer in the chain was revoked. The
// dashboard offered to create the chain and Connect answered chain_exists; it now resets instead.
describe("rooting a chain never ends at chain_exists", () => {
  const sent = (index: number) => ({
    url: calls[index]!.url.replace(/^.*\/api\/v1/, ""),
    method: calls[index]!.init.method ?? "GET",
  });
  const key = (kind: string, revokedAt: string | null = null) => ({
    id: `${kind}-${revokedAt ?? "active"}`,
    kind,
    credentialId: "cred",
    label: kind,
    chainSeq: 0,
    publicKey: "AA",
    createdAt: "2026-12-02T00:00:00Z",
    revokedAt,
  });
  const root = json(201, {
    id: "k",
    kind: "PASSKEY",
    label: "Passkey",
    chainSeq: 0,
    publicKey: "AA",
    createdAt: "t",
  });
  const chainRoot = { payload: "p", signatures: [] };
  // Portal's answer, asked together with the chain and sent first: the Passkey that is still registered.
  const registered = () =>
    json(200, [
      {
        ...{ id: "p", nickname: null, provider: null, deviceType: "multiDevice", backedUp: true },
        ...{ createdAt: "t", lastUsedAt: null, credentialId: "cred", publicKey: "AA" },
        canSign: true,
      },
    ]);

  test("an ended chain is told apart from an empty one", () => {
    const passkey = (revokedAt: string | null) =>
      ({ keys: [{ kind: "PASSKEY", credentialId: "a", revokedAt }] }) as never;
    const registered = [{ credentialId: "a" }];
    expect(chainEnded({ keys: [] }, registered)).toBe(false);
    expect(chainEnded(passkey("t"), registered)).toBe(true);
    expect(chainEnded(passkey(null), registered)).toBe(false);
    // Portal no longer has it: it signs nothing new. Not known yet: it is not called removed.
    expect(chainEnded(passkey(null), [])).toBe(true);
    expect(chainEnded(passkey(null), null)).toBe(false);
  });

  test("an ended chain is reset with the same root", async () => {
    answers.push(
      () => json(409, { code: "chain_exists" }),
      registered,
      () =>
        json(200, {
          userId: "u",
          chainRootKeyId: "",
          links: [],
          items: [key("PASSKEY", "t"), key("CLI", "t")],
        }),
      () => root.clone(),
    );
    await rootChain(chainRoot);
    expect([0, 2, 3].map(sent)).toEqual([
      { url: "/device-keys", method: "POST" },
      { url: "/device-keys", method: "GET" },
      { url: "/device-keys/reset", method: "POST" },
    ]);
    expect(JSON.parse(String(calls[3]!.init.body))).toEqual({ chainRoot });
  });

  test("a chain whose only Passkey was removed from Portal is reset too", async () => {
    answers.push(
      () => json(409, { code: "chain_exists" }),
      () => json(200, []),
      () => json(200, { userId: "u", chainRootKeyId: "", links: [], items: [key("PASSKEY")] }),
      () => root.clone(),
    );
    await rootChain(chainRoot);
    expect(sent(3)).toEqual({ url: "/device-keys/reset", method: "POST" });
  });

  test("a chain created meanwhile is used as it is", async () => {
    answers.push(
      () => json(409, { code: "chain_exists" }),
      registered,
      () => json(200, { userId: "u", chainRootKeyId: "", links: [], items: [key("PASSKEY")] }),
    );
    await rootChain(chainRoot);
    expect(calls).toHaveLength(3);
  });

  test("other refusals still fail", async () => {
    answers.push(() => json(422, { code: "document_invalid" }));
    expect(await rootChain(chainRoot).catch((error: unknown) => error)).toBeInstanceOf(
      ConnectError,
    );
  });
});
