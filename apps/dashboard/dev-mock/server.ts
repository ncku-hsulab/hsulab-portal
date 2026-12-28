/**
 * DEV ONLY. A local stand-in for Portal (port 3001, behind Vite's /api proxy) and the HsuLab
 * Connect API (port 3002), so the Connect pages can be reviewed without either backend.
 * Nothing in the app imports this file, so it never reaches a production bundle.
 *
 *   bun dev-mock/server.ts
 *   VITE_CONNECT_ORIGIN=http://localhost:3012 \
 *     bunx vite --config dev-mock/vite.config.ts --port 5181
 *
 * Ports default to 3011 (Portal) and 3012 (Connect) so a real local API on 3001 keeps running;
 * MOCK_PORTAL_PORT, MOCK_CONNECT_PORT and MOCK_ORIGIN override them. MOCK_CHAIN=empty starts
 * with no signer chain (簽名裝置 › 建立簽名鏈, and the passkey-root device link); MOCK_CHAIN=cli
 * starts with a chain of computers only (a Passkey joins through `hsulab device approve`);
 * MOCK_CHAIN=ended keeps the chain with every signer revoked (a Passkey joins it again);
 * MOCK_MEMBER_KEY=off leaves Portal without a member key, so a Passkey joins the chain as before;
 * MOCK_CHAIN=retired also marks every Portal Passkey as stopped (a reset with one answers 409);
 * `curl -X POST localhost:3012/__mock/chain?mode=empty|cli|ended|retired|default` switches while running and puts
 * the pending link K7QM3-XPDAB back to waiting. MOCK_CONNECT_DOWN=1 (or
 * `curl -X POST 'localhost:3012/__mock/connect?state=down|up'`) makes Connect answer 503, for the
 * hidden nav entry and the section's unavailable state. MOCK_LIVE=quiet|slow|bad|forbidden|busy|offline|backfill
 * (or `curl -X POST 'localhost:3012/__mock/live?mode=…'`) changes the live stream: no samples, the
 * first sample after 6 s, samples in the old relay shape (`at`), 403, 429 (Retry-After 20), 503,
 * or a full 5-minute window at once (by default only the latest stored sample, as Connect sends).
 * `curl -X POST 'localhost:3012/__mock/machine-event?name=gpu1&change=offline|online|transport|update|old|applied'`
 * changes a machine and sends Portal's realtime `connect` event (GET /api/v1/events), as Connect's P8 would. MOCK_ADMINS=on
 * starts gpu1 with administrator SSH (lab, root) and services. MOCK_TAMPER_WORDS=1 serves wrong
 * requester-device words, for the approver's refusal. MOCK_JOIN_MS=<ms> is how long after the
 * approval the enrolled machine first comes online, as if the terminal said y (8000; 0: never, or
 * use /__mock/machine-event?change=online). MOCK_CODE_MS=<ms> is how long the enrollment code lasts
 * from the first look (9 min; `POST /__mock/code` starts it over), MOCK_CODE_END=unsaid leaves the
 * end out, as Connect does today, and MOCK_SIGNERS=<n> is how many administrators a lab machine
 * has. `POST /__mock/approve-request?ports=1` approves the viewer's newest request as another
 * signer; without `ports` only the machine policy, as `hsulab connect machine requests approve`. MOCK_OWN=none starts without a personal machine of
 * one's own; MOCK_EXTEND=0 refuses extending a share, as a Connect without it does. MOCK_PASSKEYS=unsigned marks every Portal
 * Passkey `canSign: false` (an algorithm Connect cannot verify). MOCK_SLOW_PASSKEYS=<ms> delays
 * the Passkey list, for the loading frames. MOCK_LATENCY_MS=<ms> slows every Portal read and
 * MOCK_WRITE_LATENCY_MS=<ms> every Portal write. MOCK_RECOVERY=1 opens the MFA-reset re-enrollment screen.
 *
 * Pending device links (PK-1): /security/devices/link/K7QM3-XPDAB (pending), R4TW9-HZNCE (linked),
 * M2CE8-VBAQR (expired). The CLI sign-in hand-off finds K7QM3-XPDAB by its key:
 * /security/devices/link?key=<GET /__mock/handoff-key>. Method A enrollment code: WDJBM-JHTQA.
 *
 * MOCK_CROWD=on is a network of 60 machines, for the map and the lists.
 * MOCK_NAS=password|none|disabled|home|down changes NAS: the password already set, no
 * account, a disabled one, no shared folder besides home, or a NAS that does not answer.
 *
 * All names and machines below are made up for the review; passkey signatures are accepted
 * without verification (the real Connect verifies them, PROTOCOL.md §3.4).
 */
import { createHash, randomUUID } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { keyWords, signerChainWords } from "../src/features/connect/signing/fingerprint";
import { adminMock } from "./admin";
import { roleId } from "./admin-roles";
import { routesOfService } from "./admin-routes";
import { guestPublicMock } from "./admin-guests";
import { announcementsMock, announcementsState } from "./announcements";
import { canonicalize, type JsonObject } from "../src/lib/connect-jcs";

let wafMode = "protect";
let wafRevision = 1;
const wafPolicy={id:"standard",ready:true,revision:"1",block:["patch"],exceptions:[] as object[]};
const PORTAL_PORT = Number(process.env.MOCK_PORTAL_PORT ?? 3011);
const CONNECT_PORT = Number(process.env.MOCK_CONNECT_PORT ?? 3012);
const ALLOWED_ORIGIN = process.env.MOCK_ORIGIN ?? "http://localhost:5181";

const b64 = (bytes: Buffer) => bytes.toString("base64url");
const sha = (value: string | Buffer) => createHash("sha256").update(value).digest();
const keyIdOf = (publicKey: string) =>
  `sha256:${sha(Buffer.from(publicKey, "base64url")).toString("hex")}`;
/** A stand-in Ed25519 public key (32 bytes) for a named mock device, and its key ID. */
const publicKeyFor = (label: string) => b64(sha(`mock ${label}`));
const keyId = (label: string) => keyIdOf(publicKeyFor(label));
const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
const policyTime = (date: Date) => `${date.toISOString().slice(0, 19)}Z`;
const HOUR = 3_600_000;

/**
 * 帳號安全 › 登入裝置 (2026-12-07): this iPhone, browsers signed in again and again (the same
 * Safari on one Mac three times), and hsulab CLI sign-ins, which never take sign-in requests.
 */
type MockSession = {
  id: string;
  authMethod: "PASSKEY" | "EMAIL" | "DEVICE";
  device: string;
  ipAddress: string | null;
  createdAt: string;
  expiresAt: string;
  current: boolean;
  kind: "browser" | "cli";
  approvedBy?: string | null;
  acceptsSignInRequests: boolean | null;
};
const mockSession = (
  id: string,
  device: string,
  hoursAgo: number,
  others: Partial<MockSession> = {},
): MockSession => ({
  id: `00000000-0000-4000-8000-${id.padStart(12, "0")}`,
  authMethod: "PASSKEY",
  device,
  ipAddress: "10.70.0.33",
  createdAt: iso(-hoursAgo * HOUR),
  expiresAt: iso((30 * 24 - hoursAgo) * HOUR),
  current: false,
  kind: "browser",
  acceptsSignInRequests: true,
  ...others,
});
const mockSessions: MockSession[] =
  process.env.MOCK_SESSIONS === "few"
    ? [
        mockSession("1", "Safari · iOS", 2, { current: true, ipAddress: "10.70.0.21" }),
        mockSession("2", "Chrome · macOS", 26),
      ]
    : [
        mockSession("1", "Safari · iOS", 2, { current: true, ipAddress: "10.70.0.21" }),
        mockSession("2", "Safari · macOS", 5),
        mockSession("3", "HsuLab CLI (gpu-lab)", 20, {
          kind: "cli",
          acceptsSignInRequests: null,
          ipAddress: "10.70.10.8",
        }),
        mockSession("4", "Chrome · Windows", 30, {
          authMethod: "EMAIL",
          ipAddress: "140.116.1.20",
        }),
        mockSession("5", "Safari · macOS", 50),
        mockSession("6", "HsuLab CLI (henry-mbp)", 72, {
          kind: "cli",
          acceptsSignInRequests: null,
        }),
        mockSession("7", "Safari · macOS", 96, { acceptsSignInRequests: false }),
        mockSession("8", "Chrome · Android", 140, {
          authMethod: "DEVICE",
          approvedBy: "Safari · iOS",
          ipAddress: "10.70.0.45",
        }),
        mockSession("9", "Firefox · Linux", 200, { ipAddress: "10.70.0.60" }),
        mockSession("10", "HsuLab CLI (lab-a100)", 300, {
          kind: "cli",
          acceptsSignInRequests: null,
          ipAddress: "10.70.10.9",
        }),
        mockSession("11", "Edge · Windows", 400, { authMethod: "EMAIL", ipAddress: null }),
      ];
const GB = 1024 ** 3;

const me = {
  id: "0f4c1a2b-3c4d-4e5f-8a9b-0c1d2e3f4a5b",
  username: "lin",
  displayName: "林小華",
  email: "lin@example.test",
  status: "ACTIVE",
  // MOCK_ROLES=member: a member without the console (switcher hidden, /admin/* redirected or refused).
  roles: process.env.MOCK_ROLES === "member" ? ["member"] : ["member", "admin"],
};
/**
 * MOCK_STEP_UP=passkey|totp|github|none (2026-12-09): an administrator signed in by email code, so the
 * console asks for a strong factor first; the value is what the account has (none: set up a Passkey).
 * An authenticator code (any 6 digits) or the GitHub round trip verifies it.
 */
const stepUp = process.env.MOCK_STEP_UP ?? "";
let strong = !stepUp;
/**
 * MOCK_RECOVERY=1: an administrator reset this account's MFA, so the session is recovery-only (no
 * roles) and the app shows the re-enrollment screen: 新增 Passkey first, then 設定驗證器. As on Portal,
 * the session stays restricted after either; only signing in again leaves it.
 */
const recovery = process.env.MOCK_RECOVERY === "1";
const meNow = () =>
  recovery
    ? { ...me, roles: [], recoveryRequired: true, adminStepUp: false }
    : strong
      ? { ...me, adminStepUp: false }
      : { ...me, roles: ["member"], adminStepUp: true };
const appConsents =
  process.env.MOCK_CONSENTS === "0"
    ? []
    : [
        {
          applicationId: "7d1e0c4a-2b3f-4a5e-9c6d-8e7f6a5b4c3d",
          name: "論文進度表",
          owner: "王小明",
          url: "https://thesis.apps.hsulab.net/",
          grantedAt: iso(-3 * 86_400_000),
        },
        {
          applicationId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
          name: "GPU 排程",
          owner: "系統組",
          url: "https://gpu.apps.hsulab.net/",
          grantedAt: iso(-40 * 86_400_000),
        },
      ];
/** GET /me's tab bar (MOCK_TABS=a,b,c,d starts with a workspace choice). */
const tabBar: { workspace: string[]; console: string[] } = {
  workspace: process.env.MOCK_TABS?.split(",") ?? [],
  console: [],
};
const people = {
  wang: { id: "5a9e2b41-0c7d-4f3e-8b65-1d2c3e4f5a60", username: "xiaoming", name: "王小明" },
  li: { id: "9c3d7e10-6b2a-4d8f-a4c1-2e3f4a5b6c70", username: "li", name: "李老師" },
  chen: { id: "3b2a1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d", username: "chen", name: "陳同學" },
  me: { id: me.id, username: me.username, name: me.displayName },
};
const memberRole = { id: "7e6d5c4b-3a29-4180-9f8e-7d6c5b4a3928", name: "member" };

type Grant = {
  id: string;
  grantee: { type: "user" | "role"; id: string };
  granteeName: string;
  permissions: string[];
  sshAccounts: string[];
  deviceKey?: string;
  deviceLabel?: string;
  expiresAt: string | null;
  createdAt: string;
  revokedAt: string | null;
  policyVersion: number;
};
type MockMachine = {
  id: string;
  name: string;
  kind: "PERSONAL" | "LAB";
  owner: typeof people.me;
  online: boolean;
  transport: "quic" | "tcp" | "ws" | "ws-tunnel" | null;
  lastOnlineAt: string | null;
  os: string;
  arch: string;
  hostname: string;
  daemonVersion: string;
  latestVersion: string;
  permissions: string[];
  policyVersion: number;
  headHash: string;
  inventory: JsonObject;
  addresses: string[];
  services: {
    name: string;
    protocol: string;
    port: number;
    publicRoute: boolean;
    routes?: { routeId: string; host: string }[];
    mounted?: boolean | null;
  }[];
  grants: Grant[];
  ssh: {
    enabled: boolean;
    portalCert: boolean;
    accountMap: { grantee: { type: string; id: string }; accounts: string[] }[];
    sharedServer: { enabled: boolean; groups: string[] };
  };
  adminsAllowed: { tunnel: boolean; sshAccounts: string[] };
  signers: { userId: string; name: string }[];
  autoUpdate: boolean;
  pendingCommand: { id: string; kind: string; createdAt: string } | null;
  appliedPolicyVersion: number;
  reductions: { id: string; kind: string; target: string; serverTime: string; seq: number }[];
  /** The daemon's latest directory_status says it does not trust Portal's kid. */
  needsPortalKeyRepin: boolean;
  authorityChange?: MockChange | null;
  localAccounts: {
    username: string;
    createdFor: string;
    createdForUserId: string;
    createdAt: string;
    homeBytes: number | null;
    groups: string[];
  }[];
};

type MockKey = {
  id: string;
  kind: "CLI" | "PASSKEY" | "MACHINE";
  label: string;
  chainSeq: number;
  publicKey: string;
  credentialId: string | null;
  signedById: string | null;
  revokedAt: string | null;
  createdAt: string;
  payload: string;
  /** The head after this entry: the link's hash, a bundle's MACHINE link hash, "" for an implicit root. */
  hash: string;
};

/** A real device-link chain (canonical payloads, prevHash continuity); signatures are fake. */
const chainState = { generation: 0, keys: [] as MockKey[] };
function appendLink(
  kind: MockKey["kind"],
  label: string,
  publicKey: string,
  extra: {
    credentialId?: string;
    signedById?: string | null;
    noiseKey?: string;
    ageMs?: number;
  } = {},
) {
  const keys = chainState.keys;
  const previous = keys[keys.length - 1];
  const link: JsonObject = {
    type: "hsulab.device-link/1",
    userId: me.id,
    chainSeq: keys.length,
    prevHash: previous?.hash ?? "",
    newKey: {
      keyId: keyIdOf(publicKey),
      type: kind === "PASSKEY" ? "webauthn" : "ed25519",
      publicKey,
      label,
    },
    label,
  };
  if (kind !== "PASSKEY") link.noiseKey = extra.noiseKey ?? b64(sha(`${label} noise`));
  if (kind === "MACHINE") link.kind = "MACHINE";
  const key: MockKey = {
    id: randomUUID(),
    kind,
    label,
    chainSeq: keys.length,
    publicKey,
    credentialId: extra.credentialId ?? null,
    signedById: extra.signedById === undefined ? (previous?.id ?? null) : extra.signedById,
    revokedAt: null,
    createdAt: iso(-(extra.ageMs ?? 0)),
    payload: b64(Buffer.from(canonicalize(link))),
    hash: b64(sha(Buffer.from(canonicalize(link)))),
  };
  keys.push(key);
  return key;
}
const headHash = () => chainState.keys[chainState.keys.length - 1]?.hash ?? "";

/** A chain entry stored as given (a chain root, a bundle, a pending link), like Connect's rows. */
function appendEntry(
  entry: Pick<MockKey, "kind" | "label" | "publicKey" | "payload" | "hash"> &
    Partial<Pick<MockKey, "credentialId" | "signedById">>,
) {
  const keys = chainState.keys;
  const key: MockKey = {
    id: randomUUID(),
    chainSeq: keys.length,
    credentialId: null,
    signedById: keys[keys.length - 1]?.id ?? null,
    revokedAt: null,
    createdAt: iso(),
    ...entry,
  };
  keys.push(key);
  return key;
}
const rootKey = appendLink("CLI", "MacBook Pro", b64(sha("cli-1")), {
  signedById: null,
  ageMs: 30 * 24 * HOUR,
});
const passkey = appendLink("PASSKEY", "iCloud 鑰匙圈", b64(sha("passkey-1")), {
  credentialId: b64(sha("credential-1")),
  ageMs: 28 * 24 * HOUR,
});
appendLink("CLI", "實驗室桌機", b64(sha("cli-2")), {
  signedById: passkey.id,
  ageMs: 3 * 24 * HOUR,
});
appendLink("MACHINE", "lin-mbp", b64(sha("lin-mbp machine")), { ageMs: 20 * 24 * HOUR });
appendLink("MACHINE", "gpu-duo", b64(sha("gpu-duo machine")), { ageMs: 10 * 24 * HOUR });
const defaultChain = [...chainState.keys];
/** A chain started by the CLI, with no Passkey in it: its first computer and one it approved. */
const cliChain = () => {
  chainState.keys = [defaultChain[0]!];
  appendLink("CLI", "實驗室桌機", b64(sha("cli-2")), { ageMs: 3 * 24 * HOUR });
  return [...chainState.keys];
};
/** Every signer revoked, the rows kept (2026-12-04: the last Passkey was removed): a reset roots it. */
const endedChain = () =>
  defaultChain
    .filter((key) => key.kind !== "MACHINE")
    .map((key) => ({ ...key, revokedAt: new Date(Date.now() - HOUR).toISOString() }));
/** Key IDs that stopped signing for good (Connect's retiredKeyIds; a reset with one is refused). */
const retiredKeys = new Set<string>();
/** Every signer revoked and every Portal Passkey stopped signing before (2026-12-06): add one. */
const retiredChain = () => {
  for (const item of portalPasskeys) retiredKeys.add(keyIdOf(item.publicKey));
  return endedChain();
};
if (process.env.MOCK_CHAIN === "empty") chainState.keys = [];
if (process.env.MOCK_CHAIN === "ended") chainState.keys = endedChain();
if (process.env.MOCK_CHAIN === "cli") chainState.keys = cliChain();
const myRoot = () => (chainState.keys[0] ? keyIdOf(chainState.keys[0].publicKey) : "");
const linksTo = (key: MockKey) =>
  chainState.keys.slice(0, key.chainSeq + 1).map((item) => ({
    payload: item.payload,
    signatures:
      item.hash === "" && item.chainSeq === 0
        ? []
        : [{ type: "ed25519", keyId: keyIdOf(item.publicKey), signature: "bW9jaw" }],
  }));
/** The whole chain, sorted by chainSeq, as approvals carry it (T-B6). */
const wholeChain = () => {
  const last = chainState.keys[chainState.keys.length - 1];
  return last ? [{ links: linksTo(last) }] : [];
};
/** A key as GET /device-keys lists it: the chain comes once at the top (Connect 12.27). */
function keyJson(key: MockKey) {
  const { payload: _payload, ...rest } = key;
  return { ...rest, proofLength: key.chainSeq + 1 };
}
const roots: Record<string, string | null> = {
  [people.wang.id]: keyId("root-wang"),
  [people.li.id]: keyId("root-li"),
  [people.chen.id]: null,
};
const rootOf = (userId: string) => (userId === me.id ? myRoot() || null : (roots[userId] ?? null));

function machine(partial: Partial<MockMachine> & Pick<MockMachine, "id" | "name">): MockMachine {
  return {
    kind: "PERSONAL",
    owner: people.me,
    online: true,
    transport: "quic",
    lastOnlineAt: iso(),
    os: "Ubuntu 24.04",
    arch: "x86_64",
    hostname: `${partial.name}.lab`,
    daemonVersion: "0.9.3",
    latestVersion: "0.9.3",
    permissions: ["VIEW", "FORWARD", "SSH"],
    policyVersion: 3,
    headHash: b64(sha(partial.name)),
    inventory: {},
    addresses: [],
    services: [],
    grants: [],
    ssh: {
      enabled: true,
      portalCert: false,
      accountMap: [],
      sharedServer: { enabled: false, groups: [] },
    },
    adminsAllowed: { tunnel: false, sshAccounts: [] },
    signers: [{ userId: me.id, name: me.displayName }],
    autoUpdate: true,
    pendingCommand: null,
    localAccounts: [],
    reductions: [],
    needsPortalKeyRepin: false,
    ...partial,
    appliedPolicyVersion: partial.appliedPolicyVersion ?? partial.policyVersion ?? 3,
  };
}

const machines: MockMachine[] = [
  machine({
    id: "7d1f4c52-3a8e-4b6d-9c21-5e0a8f2b9d10",
    name: "gpu1",
    kind: "LAB",
    policyVersion: 13,
    inventory: {
      cpu: {
        vendor: "AMD",
        model: "AMD EPYC 7543",
        cores: 32,
        threads: 64,
        baseHz: 2_800_000_000,
        maxHz: 3_700_000_000,
      },
      memory: { totalBytes: 128 * GB, type: "DDR4", speedMTs: 3200 },
      system: { vendor: "Supermicro", model: "AS-4124GS-TNR" },
      gpus: [
        {
          vendor: "NVIDIA",
          model: "NVIDIA GeForce RTX 4090",
          memoryBytes: 24 * GB,
          driverVersion: "550.54.15",
        },
        {
          vendor: "NVIDIA",
          model: "NVIDIA GeForce RTX 4090",
          memoryBytes: 24 * GB,
          driverVersion: "550.54.15",
        },
        // Mixed models: the GPU group lists one line per model.
        {
          vendor: "NVIDIA",
          model: "NVIDIA RTX A6000",
          memoryBytes: 48 * GB,
          driverVersion: "550.54.15",
        },
      ],
      drives: [
        { model: "SAMSUNG MZQL21T9HCJR", sizeBytes: 1_920_383_410_176, kind: "nvme" },
        { model: "ST8000NM017B", sizeBytes: 8_001_563_222_016, kind: "hdd" },
      ],
      interfaces: [
        { name: "eno1", kind: "ethernet", speedMbps: 10_000 },
        { name: "eno2", kind: "ethernet" },
      ],
      disks: [
        { mount: "/", totalBytes: 2000 * GB },
        { mount: "/boot/efi", totalBytes: GB / 2 },
        { mount: "/data", totalBytes: 8000 * GB },
      ],
    },
    addresses: [
      "fdec:19e3:3e87:496d:18a2:7cff:fe11:2a05",
      "10.70.20.5",
      "fe80::18a2:7cff:fe11:2a05",
      "100.96.12.5",
      "140.116.0.5",
    ],
    services: [
      {
        name: "jupyter",
        protocol: "HTTP",
        port: 8888,
        publicRoute: true,
        routes: [{ routeId: randomUUID(), host: "jupyter.hsulab.net" }],
      },
      { name: "tensorboard", protocol: "HTTP", port: 6006, publicRoute: false },
      // Public, but gpu1's Mesh policy does not let the gateway in: 還差一步.
      { name: "ollama", protocol: "HTTP", port: 11434, publicRoute: true },
      { name: "postgres", protocol: "TCP", port: 5432, publicRoute: false },
    ],
    grants: [
      {
        id: "11111111-2222-4333-8444-555555555501",
        grantee: { type: "user", id: people.wang.id },
        granteeName: people.wang.name,
        permissions: ["VIEW", "SSH"],
        sshAccounts: ["xiaoming"],
        deviceKey: keyId("wang-mba"),
        deviceLabel: "MacBook Air",
        expiresAt: iso(3 * HOUR),
        createdAt: iso(-HOUR),
        revokedAt: null,
        policyVersion: 12,
      },
      {
        id: "11111111-2222-4333-8444-555555555502",
        grantee: { type: "user", id: people.li.id },
        granteeName: people.li.name,
        permissions: ["VIEW", "FORWARD"],
        sshAccounts: [],
        expiresAt: null,
        createdAt: iso(-20 * 24 * HOUR),
        revokedAt: null,
        policyVersion: 4,
      },
      // gpu1 reports `chen` as a system account, so 陳同學 gets no same-name login (系統帳號).
      {
        id: "11111111-2222-4333-8444-555555555503",
        grantee: { type: "user", id: people.chen.id },
        granteeName: people.chen.name,
        permissions: ["VIEW", "SSH"],
        sshAccounts: ["chen"],
        expiresAt: null,
        createdAt: iso(-2 * 24 * HOUR),
        revokedAt: null,
        policyVersion: 11,
      },
    ],
    ssh: {
      enabled: true,
      portalCert: true,
      // 李老師 maps to "lab", which hsulabd reports missing (找不到).
      accountMap: [{ grantee: { type: "user", id: people.li.id }, accounts: ["lab"] }],
      // MOCK_AUTO_CREATE=off: gpu1 without 自動建立帳號 (the missing-account fixes).
      sharedServer: { enabled: process.env.MOCK_AUTO_CREATE !== "off", groups: ["docker", "gpu"] },
    },
    signers: [
      { userId: me.id, name: "林小華" },
      { userId: people.li.id, name: "李老師" },
    ],
    needsPortalKeyRepin: true,
    localAccounts: [
      {
        username: "xiaoming",
        createdFor: "王小明",
        createdForUserId: people.wang.id,
        createdAt: iso(-26 * 24 * HOUR),
        homeBytes: Math.round(12.4 * GB),
        groups: ["docker", "gpu"],
      },
      {
        username: "chen",
        createdFor: "陳同學",
        createdForUserId: people.chen.id,
        createdAt: iso(-9 * 24 * HOUR),
        homeBytes: Math.round(28.6 * GB),
        groups: ["gpu"],
      },
    ],
  }),
  machine({
    id: "8e2a5d63-4b9f-4c7e-8d32-6f1b9a3c0e21",
    name: "lin-mbp",
    transport: "tcp",
    os: "macOS 26.1",
    arch: "arm64",
    inventory: {
      cpu: { vendor: "Apple", model: "Apple M4 Pro", cores: 14, threads: 14 },
      memory: { totalBytes: 48 * GB, type: "LPDDR5" },
      system: { vendor: "Apple", model: "MacBook Pro" },
      gpus: [{ vendor: "Apple", model: "Apple M4 Pro" }],
      drives: [{ model: "APPLE SSD AP1024Z", sizeBytes: 1_000_555_581_440, kind: "nvme" }],
      interfaces: [{ name: "en0", kind: "wifi" }],
      disks: [
        { mount: "/", totalBytes: 1000 * GB },
        { mount: "/System/Volumes/Data", totalBytes: 1000 * GB },
      ],
    },
    addresses: ["192.168.1.23"],
  }),
  machine({
    id: "9f3b6e74-5c0a-4d8f-9e43-7a2c0b4d1f32",
    name: "nas-backup",
    online: false,
    transport: null,
    lastOnlineAt: iso(-3 * HOUR),
    os: "Debian 13",
    daemonVersion: "0.9.1",
    latestVersion: "0.9.4",
    pendingCommand: { id: randomUUID(), kind: "restart", createdAt: iso(-HOUR) },
    needsPortalKeyRepin: true,
    localAccounts: [
      {
        username: "backup",
        createdFor: "陳同學",
        createdForUserId: people.chen.id,
        createdAt: iso(-40 * 24 * HOUR),
        homeBytes: Math.round(3.2 * GB),
        groups: [],
      },
    ],
    inventory: {
      cpu: { vendor: "Intel", model: "Intel(R) N100", cores: 4, threads: 4, maxHz: 3_400_000_000 },
      memory: { totalBytes: 16 * GB, type: "DDR5", speedMTs: 4800 },
      gpus: [],
      drives: [{ model: "WD Red SN700 500GB", sizeBytes: 500_107_862_016, kind: "nvme" }],
      interfaces: [{ name: "enp1s0", kind: "ethernet", speedMbps: 2500 }],
      disks: [{ mount: "/", totalBytes: 500 * GB }],
    },
  }),
  machine({
    id: "a04c7f85-6d1b-4e90-8f54-8b3d1c5e2a43",
    name: "lab-a100",
    kind: "LAB",
    owner: people.li as typeof people.me,
    transport: "quic",
    ssh: {
      enabled: true,
      portalCert: true,
      accountMap: [{ grantee: { type: "user", id: me.id }, accounts: ["lin"] }],
      sharedServer: { enabled: false, groups: [] },
    },
    signers: [
      { userId: me.id, name: "林小華" },
      { userId: people.li.id, name: "李老師" },
    ],
    inventory: {
      cpu: { vendor: "Intel", model: "Intel(R) Xeon(R) Gold 6338", cores: 32, threads: 64 },
      memory: { totalBytes: 512 * GB },
      gpus: [{ vendor: "NVIDIA", model: "NVIDIA A100-SXM4-80GB", memoryBytes: 80 * GB }],
      drives: [],
      interfaces: [],
      disks: [],
    },
    services: [
      { name: "jupyter", protocol: "HTTP", port: 8888, publicRoute: false, mounted: true },
    ],
    grants: [
      {
        id: randomUUID(),
        grantee: { type: "user", id: me.id },
        granteeName: "你",
        permissions: ["VIEW", "FORWARD", "SSH"],
        sshAccounts: ["lin"],
        expiresAt: iso(3 * HOUR),
        createdAt: iso(-HOUR),
        revokedAt: null,
        policyVersion: 7,
      },
    ],
  }),
  // Eight identical GPUs and two identical GPUs: the GPU group's one-line model summary.
  machine({
    id: "c26e9107-8f3d-4a02-a176-0d5f3e7a4c65",
    name: "gpu-h100",
    kind: "LAB",
    inventory: {
      cpu: { vendor: "AMD", model: "AMD EPYC 9454", cores: 48, threads: 96 },
      memory: { totalBytes: 1024 * GB, type: "DDR5", speedMTs: 4800 },
      gpus: Array.from({ length: 8 }, () => ({
        vendor: "NVIDIA",
        model: "NVIDIA H100 80GB HBM3",
        memoryBytes: 80 * GB,
        driverVersion: "550.54.15",
      })),
      drives: [],
      interfaces: [{ name: "ens1f0", kind: "ethernet", speedMbps: 100_000 }],
      disks: [{ mount: "/", totalBytes: 3.5 * 1024 * GB }],
    },
  }),
  machine({
    id: "d37fa218-9a4e-4b13-b287-1e6a4f8b5d76",
    name: "gpu-duo",
    // A stream server of one's own: 「RTMP」 on a personal machine.
    services: [{ name: "obs", protocol: "TCP", port: 1935, publicRoute: false }],
    inventory: {
      cpu: { vendor: "Intel", model: "Intel(R) Core(TM) i9-14900K", cores: 24, threads: 32 },
      memory: { totalBytes: 64 * GB, type: "DDR5", speedMTs: 5600 },
      gpus: [0, 1].map(() => ({
        vendor: "NVIDIA",
        model: "NVIDIA GeForce RTX 3090",
        memoryBytes: 24 * GB,
      })),
      drives: [],
      interfaces: [{ name: "enp5s0", kind: "ethernet", speedMbps: 2500 }],
      disks: [{ mount: "/", totalBytes: 2 * 1024 * GB }],
    },
  }),
  machine({
    id: "b15d8096-7e2c-4fa1-9065-9c4e2d6f3b54",
    name: "gpu2",
    kind: "LAB",
    owner: people.li as typeof people.me,
    permissions: [],
    signers: [{ userId: people.li.id, name: "李老師" }],
  }),
  // The lab's file server, shared with a role: one SMB row for every member.
  machine({
    id: "f1a8c3e2-4b7d-4e59-a6c0-3d9b2e7f5a18",
    name: "lab-nas",
    kind: "LAB",
    owner: people.li as typeof people.me,
    permissions: ["VIEW"],
    os: "DSM 7.2",
    signers: [{ userId: people.li.id, name: "李老師" }],
    services: [{ name: "smb", protocol: "TCP", port: 445, publicRoute: false }],
    grants: [
      {
        id: "11111111-2222-4333-8444-555555555510",
        grantee: { type: "role", id: roleId(10) },
        granteeName: "成員",
        permissions: ["VIEW"],
        sshAccounts: [],
        expiresAt: null,
        createdAt: iso(-30 * 24 * HOUR),
        revokedAt: null,
        policyVersion: 2,
      },
    ],
  }),
  // 王小明's own personal machine, shared with the mock administrator (lin): opened from 分享給我
  // it is the member view (no management, no other people); opened from 管理主控台 it is the
  // administrator's view (manage, with the 以管理員身分檢視 note). Signers: 王小明 only.
  machine({
    id: "c4f7a2d1-8b3e-4d6a-9f10-2e5b7c9a1d43",
    name: "xiaoming-pc",
    owner: people.wang as typeof people.me,
    authorityChange: offerSeed("c4f7a2d1-8b3e-4d6a-9f10-2e5b7c9a1d43", "seed", "keep"),
    os: "Ubuntu 22.04",
    permissions: ["VIEW", "SSH"],
    ssh: {
      enabled: true,
      portalCert: true,
      accountMap: [],
      sharedServer: { enabled: false, groups: [] },
    },
    signers: [{ userId: people.wang.id, name: "王小明" }],
    addresses: ["10.70.20.31"],
    services: [{ name: "notebook", protocol: "HTTP", port: 8888, publicRoute: false }],
    grants: [
      {
        id: randomUUID(),
        grantee: { type: "user", id: me.id },
        granteeName: "林小華",
        permissions: ["VIEW", "SSH"],
        sshAccounts: ["lin"],
        expiresAt: iso(20 * HOUR),
        createdAt: iso(-HOUR),
        revokedAt: null,
        policyVersion: 3,
      },
    ],
  }),
];
// MOCK_ADMINS=on starts gpu1 with administrator SSH as lab and root, and services (PROTOCOL.md 12.28).
if (process.env.MOCK_ADMINS === "on")
  for (const m of machines)
    if (m.name === "gpu1") m.adminsAllowed = { tunnel: true, sshAccounts: ["lab", "root"] };
/**
 * MOCK_CROWD=on: a lab of 60 machines. The other members' own are only in the network, as Connect
 * lists them; a few lend me a port. The lab's are in the machine list too.
 */
const crowdNodes: {
  id: string;
  name: string;
  owner: string;
  online: boolean;
  ports: { proto: string; from: number; to: number }[];
}[] = [];
if (process.env.MOCK_CROWD === "on") {
  const uuid = (n: number) => `0c0c0c0c-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const port = (n: number) => [{ proto: "TCP", from: n, to: n }];
  const lent: Record<number, { proto: string; from: number; to: number }[]> = {
    3: port(3389),
    11: port(5900),
    20: port(5432),
    27: [...port(445), ...port(554)],
  };
  const owners = "amy ben chiahao doris eric fiona gary hsinyi ivan jason kelly".split(" ");
  const kinds = ["mbp", "desktop", "ws", "mini"];
  for (let n = 0; n < 36; n++) {
    const owner = owners[(n * 7) % owners.length]!;
    crowdNodes.push({
      id: uuid(n),
      name: `${owner}-${kinds[Math.floor(n / owners.length)]}`,
      owner,
      online: n % 4 !== 1,
      ports: lent[n] ?? [],
    });
  }
  for (let n = 0; n < 14; n++)
    machines.push(
      machine({
        id: uuid(100 + n),
        name: `lab-node-${String(n + 1).padStart(2, "0")}`,
        kind: "LAB",
        owner: people.li as typeof people.me,
        online: n % 5 !== 3,
        permissions: [],
        signers: [{ userId: people.li.id, name: "李老師" }],
      }),
    );
}
if (process.env.MOCK_OWN === "none")
  for (let i = machines.length - 1; i >= 0; i--)
    if (machines[i]!.owner.id === me.id && machines[i]!.kind === "PERSONAL") machines.splice(i, 1);
const aliases: Record<string, string> = { "old-gpu": "gpu1" };

/**
 * The CLI sign-ins of the caller (Portal /me/cli-sessions). `machineId` tags the machine a sign-in
 * was made for: a label, not authority. The current one is the browser's own CLI, if any.
 */
const mockCliSessions: {
  id: string;
  deviceLabel: string | null;
  scope: "full" | "connect";
  machineId: string | null;
  createdAt: string;
  lastUsedAt: string | null;
  current: boolean;
}[] = [
  {
    id: "2f6e1c0a-7b1d-4c3e-9a8f-1d2c3b4a5e61",
    deviceLabel: "HsuLab CLI (lab-gpu-01)",
    scope: "full",
    machineId: machines.find((m) => m.name === "gpu1")?.id ?? null,
    createdAt: iso(-3 * 24 * HOUR),
    lastUsedAt: iso(-HOUR),
    current: false,
  },
  {
    id: "7a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c72",
    deviceLabel: "HsuLab CLI (lin-mbp)",
    scope: "full",
    machineId: null,
    createdAt: iso(-10 * 24 * HOUR),
    lastUsedAt: iso(-5 * 60_000),
    current: true,
  },
  {
    id: "b8c9d0e1-f2a3-4b4c-8d5e-6f7a8b9c0d83",
    deviceLabel: "HsuLab CLI (xiaoming-pc)",
    scope: "connect",
    machineId: machines.find((m) => m.name === "xiaoming-pc")?.id ?? null,
    createdAt: iso(-2 * 24 * HOUR),
    lastUsedAt: null,
    current: false,
  },
];

function relation(m: MockMachine) {
  const mine = m.owner.id === me.id;
  return { mine, canSign: m.signers.some((signer) => signer.userId === me.id) };
}

function machineJson(m: MockMachine) {
  const { mine, canSign } = relation(m);
  const permissions = mine ? [] : m.permissions;
  const myGrant = m.grants.find((g) => g.grantee.id === me.id && !g.revokedAt);
  return {
    id: m.id,
    name: m.name,
    kind: m.kind,
    ownerUserId: m.owner.id,
    hostname: m.hostname,
    os: m.os,
    arch: m.arch,
    daemonVersion: m.daemonVersion,
    online: m.online,
    transport: m.transport,
    lastOnlineAt: m.lastOnlineAt,
    policyVersion: m.policyVersion,
    disabled: false,
    mine,
    permissions,
    ownerName: m.owner.name,
    ownerUsername: usernameOf(m.owner.id),
    canSign,
    myGrantExpiresAt: myGrant?.expiresAt ?? null,
    pendingRequestCount: canSign
      ? requests.filter((r) => r.machineId === m.id && r.status === "PENDING").length
      : 0,
    needsPortalKeyRepin: m.needsPortalKeyRepin,
    // GAP fields (not in openapi.yaml).
    discoverable: m.kind === "LAB",
    latestVersion: m.latestVersion,
  };
}

/** The SSH settings, each mapping bound to the person's chain as Connect returns it. */
const sshJson = (m: MockMachine) => ({
  ...m.ssh,
  accountMap: m.ssh.accountMap.map((entry) => ({
    ...entry,
    grantee:
      entry.grantee.type === "user"
        ? { ...entry.grantee, chainRootKeyId: rootOf(entry.grantee.id) ?? "" }
        : entry.grantee,
  })),
});

/** A person's Portal username (the same-name account); "" for roles and strangers. */
const usernameOf = (id: string) =>
  Object.values(people).find((person) => person.id === id)?.username ?? "";

/**
 * `sshLogin` and `sshd` (Connect 2026-12-07): the caller's certificate accounts, and OpenSSH on
 * the machine. A Mac mock has 遠端登入 off, lab-a100's sshd is stopped, and gpu1 has no host keys,
 * one mapped account that does not exist (lab) and one system account (chen). lab-a100 runs an
 * hsulabd that reports no accounts (未回報).
 */
function sshFacts(m: MockMachine) {
  if (!m.online) return { sshLogin: null, sshd: null };
  const map = (m.ssh.accountMap ?? []).filter((entry) => entry.grantee.id === me.id);
  const mine =
    relation(m).mine ||
    m.grants.some((g) => g.grantee.id === me.id && g.permissions.includes("SSH"));
  const accounts = map.length ? map.flatMap((entry) => entry.accounts) : [me.username];
  const mac = /mac/i.test(m.os ?? "");
  return {
    sshLogin: m.ssh.enabled && mine ? { accounts, sameNameDefault: !map.length } : null,
    sshd: {
      listening: !mac && m.name !== "lab-a100",
      hostKeys: !mac && m.name !== "gpu1",
      accounts:
        m.name === "lab-a100"
          ? []
          : [
              me.username,
              "lab",
              // 李老師's same-name account: hsulabd reports it missing on gpu1.
              ...(m.name === "gpu1" ? ["li"] : []),
              ...m.grants.flatMap((g) => g.sshAccounts),
            ]
              .filter((name, index, all) => all.indexOf(name) === index)
              .map((username) => ({
                username,
                exists: username !== "lab" && username !== "li",
                system: m.name === "gpu1" && username === "chen",
              })),
      // gpu1's sshd allows root; lab-a100's `sshd -T` failed, so it reports nothing; the others refuse it.
      loginAccounts: m.name === "lab-a100" ? null : ["chen", "lab", me.username, "xiaoming"].sort(),
      rootLogin: m.name === "gpu1" ? "allowed" : m.name === "lab-a100" ? null : "refused",
      reportedAt: iso(),
    },
  };
}

/** `sshLogins` and `adminAccess` (PROTOCOL.md 12.28): each source of the caller's logins, and the admin controls. */
function adminFacts(m: MockMachine) {
  const facts = sshFacts(m);
  const admin = m.adminsAllowed.sshAccounts;
  const sshLogins = [
    ...(facts.sshLogin
      ? [
          {
            source: relation(m).mine ? "owner" : "grant",
            grantId: relation(m).mine
              ? "owner"
              : (m.grants.find((g) => g.grantee.id === me.id)?.id ?? ""),
            ...facts.sshLogin,
          },
        ]
      : []),
    ...(me.roles.includes("admin") && m.ssh.enabled && admin.length
      ? [{ source: "admin", grantId: "admin", accounts: admin, sameNameDefault: false }]
      : []),
  ];
  return {
    sshLogins,
    adminAccess: {
      sshEnabled: m.ssh.enabled,
      portalCert: m.ssh.portalCert,
      accounts: admin.filter((name) => name !== "root"),
      root: admin.includes("root"),
      forward: m.adminsAllowed.tunnel,
      rootLogin: facts.sshd?.rootLogin ?? null,
    },
  };
}

const grantJson = (g: Grant) => ({
  ...g,
  granteeUsername: g.grantee.type === "user" ? usernameOf(g.grantee.id) : "",
  deviceLabel: g.deviceLabel ?? null,
  // As Connect: the list does not say which chain a person's share names.
  grantee: g.grantee,
  // Connect names the key's row, which only its owner can look up.
  deviceKeyId:
    chainState.keys.find((key) => keyIdOf(key.publicKey) === g.deviceKey)?.id ??
    g.deviceKey ??
    null,
  requestId: null,
});

/**
 * Handover (PROTOCOL.md 12.1b): one open change per machine, as Connect keeps it. The mock does
 * not check signatures; it moves the states the way Connect does.
 */
type MockChange = {
  id: string;
  status: "PENDING_ACCEPTANCE" | "PENDING_SIGNATURE" | "APPLIED" | "DECLINED" | "CANCELED";
  previousOwner: "keep" | "remove";
  target: { type: "user" | "lab"; userId?: string; username?: string };
  version: number;
  prevHash: string;
  offerHash: string;
  createdAt: string;
  updatedAt: string;
  doc: JsonObject;
};

/** Connect's capability names (PROTOCOL.md 12.1b) for the caller of this mock. */
function capabilitiesOf(m: MockMachine): string[] {
  const { mine, canSign } = relation(m);
  const admin = me.roles.includes("admin");
  const granted = m.grants.some((grant) => grant.grantee.id === me.id && !grant.revokedAt);
  const lab = m.kind === "LAB";
  const caps: string[] = [];
  if (mine || canSign || granted || admin) caps.push("view_all");
  if (mine || canSign || admin) caps.push("reduce");
  if (canSign) caps.push("sign");
  if (mine || (lab && admin)) caps.push("approve", "handover");
  return caps;
}

function authorityOf(m: MockMachine) {
  return { type: m.kind === "LAB" ? "lab" : "user", userId: m.owner.id };
}

/** The offer or the final version (with its payload) only where the caller may see it. */
function changeJson(m: MockMachine, change: MockChange, withPayload: boolean) {
  const open = change.status === "PENDING_ACCEPTANCE" || change.status === "PENDING_SIGNATURE";
  return {
    id: change.id,
    machineId: m.id,
    status: change.status,
    previousOwner: change.previousOwner,
    target: change.target,
    proposedBy: { userId: me.id, name: me.displayName, username: me.username },
    version: change.version,
    prevHash: change.prevHash,
    offerHash: change.offerHash,
    signers: [],
    stale: false,
    payload: withPayload && open ? signable(change.doc).payload : null,
    challenge: withPayload && open ? signable(change.doc).challenge : undefined,
    createdAt: change.createdAt,
    updatedAt: change.updatedAt,
    decidedAt: null,
    appliedVersion: change.status === "APPLIED" ? change.version : null,
  };
}

/** The open change, when the caller may see it: its proposer or current signers, or its target. */
function pendingFor(m: MockMachine) {
  const change = m.authorityChange;
  if (!change || change.status === "APPLIED") return null;
  const seen = capabilitiesOf(m).includes("handover") || change.target.userId === me.id;
  return seen ? changeJson(m, change, false) : null;
}

/** An offer another member made to me, waiting for my acceptance. */
function offerSeed(machineId: string, from: string, previous: "keep" | "remove") {
  const doc: JsonObject = {
    type: "hsulab.machine-policy/1",
    machineId,
    version: 9,
    kind: "PERSONAL",
    ownerUserId: me.id,
    authorityChange: { to: { type: "user", userId: me.id } },
  };
  return {
    id: randomUUID(),
    status: "PENDING_ACCEPTANCE" as const,
    previousOwner: previous,
    target: { type: "user" as const, userId: me.id, username: me.username },
    version: 9,
    prevHash: `sha256:${from}`,
    offerHash: `sha256:${createHash("sha256").update(canonicalize(doc)).digest("hex")}`,
    createdAt: iso(-HOUR),
    updatedAt: iso(-HOUR),
    doc,
  };
}

/** The machine's authority routes: propose, read, accept, decline, cancel, submit. */
async function authorityRoute(
  m: MockMachine,
  cid: string | undefined,
  action: string | undefined,
  req: IncomingMessage,
  res: ServerResponse,
) {
  const current = m.authorityChange ?? null;
  if (!cid) {
    if (req.method === "GET")
      return send(res, 200, { items: current ? [changeJson(m, current, false)] : [] });
    if (!capabilitiesOf(m).includes("handover")) return problem(res, 403, "not_a_signer");
    if (
      current &&
      current.status !== "APPLIED" &&
      current.status !== "DECLINED" &&
      current.status !== "CANCELED"
    )
      return problem(res, 409, "authority_change_pending");
    const input = await body(req);
    const target = input.target as { type: "user" | "lab"; userId?: string; username?: string };
    const lab = target.type === "lab";
    const to = lab ? undefined : Object.values(people).find((p) => p.id === target.userId);
    if (!lab && !to) return problem(res, 422, "authority_invalid");
    const version = m.policyVersion + 1;
    const doc: JsonObject = {
      type: "hsulab.machine-policy/1",
      machineId: m.id,
      version,
      kind: lab ? "LAB" : "PERSONAL",
      ownerUserId: lab ? me.id : (to?.id ?? me.id),
      authorityChange: {
        to: lab ? { type: "lab", userId: me.id } : { type: "user", userId: to?.id ?? me.id },
      },
    };
    const next: MockChange = {
      id: randomUUID(),
      status: lab ? "PENDING_SIGNATURE" : "PENDING_ACCEPTANCE",
      previousOwner: input.previousOwner === "remove" ? "remove" : "keep",
      target: lab ? { type: "lab" } : { type: "user", userId: to!.id, username: to!.username },
      version,
      prevHash: m.headHash,
      offerHash: `sha256:${createHash("sha256").update(canonicalize(doc)).digest("hex")}`,
      createdAt: iso(),
      updatedAt: iso(),
      doc,
    };
    m.authorityChange = next;
    return send(res, 201, changeJson(m, next, true));
  }
  if (!current || current.id !== cid) return problem(res, 404, "not_found");
  if (!action) return send(res, 200, changeJson(m, current, true));
  await body(req);
  const at = iso();
  if (action === "accept") {
    if (current.status !== "PENDING_ACCEPTANCE") return problem(res, 409, "authority_change_stale");
    current.status = "PENDING_SIGNATURE";
    current.updatedAt = at;
    return send(res, 200, changeJson(m, current, true));
  }
  if (action === "decline" || action === "cancel") {
    if (current.status !== "PENDING_ACCEPTANCE" && action === "decline")
      return problem(res, 409, "authority_change_stale");
    current.status = action === "decline" ? "DECLINED" : "CANCELED";
    current.updatedAt = at;
    return send(res, 200, changeJson(m, current, false));
  }
  if (action === "submit") {
    if (current.status !== "PENDING_SIGNATURE") return problem(res, 409, "authority_change_stale");
    const previous = m.owner;
    if (current.target.type === "lab") m.kind = "LAB";
    else {
      const to = Object.values(people).find((p) => p.id === current.target.userId);
      if (to) m.owner = to as typeof people.me;
      m.kind = "PERSONAL";
    }
    if (current.previousOwner === "remove") {
      m.grants = m.grants.filter((grant) => grant.grantee.id !== previous.id);
    } else if (previous.id === me.id && current.target.type !== "lab") {
      m.grants.push({
        id: randomUUID(),
        grantee: { type: "user", id: me.id },
        granteeName: me.displayName,
        permissions: ["VIEW", "FORWARD"],
        sshAccounts: [],
        deviceLabel: undefined,
        expiresAt: null,
        createdAt: at,
        revokedAt: null,
        policyVersion: current.version,
      });
    }
    m.policyVersion = current.version;
    m.headHash = `sha256:${randomUUID().replaceAll("-", "")}`;
    m.appliedPolicyVersion = current.version;
    current.status = "APPLIED";
    current.updatedAt = at;
    return send(res, 201, {
      machineId: m.id,
      version: current.version,
      headHash: m.headHash,
      status: "APPLIED",
    });
  }
  return problem(res, 404, "not_found");
}

function detailJson(m: MockMachine) {
  const last = sample(m, Date.now());
  return {
    ...machineJson(m),
    capabilities: capabilitiesOf(m),
    authority: authorityOf(m),
    pendingAuthorityChange: pendingFor(m),
    machineKey: b64(sha(`${m.name} machine`)),
    machineKeyId: keyIdOf(b64(sha(`${m.name} machine`))),
    noiseKey: b64(sha(`${m.name} noise`)),
    autoUpdate: m.autoUpdate,
    latestVersion: m.latestVersion,
    appliedPolicyVersion: m.appliedPolicyVersion,
    relayHealthy: true,
    networkRxBytesPerSec: m.online ? last.networkRxBytesPerSec : null,
    networkTxBytesPerSec: m.online ? last.networkTxBytesPerSec : null,
    grantId: relation(m).mine
      ? "owner"
      : (m.grants.find((g) => g.grantee.id === me.id)?.id ?? null),
    policy: {
      ssh: sshJson(m),
      adminsAllowed: m.adminsAllowed,
      ownerAnyPort: true,
      signers: m.signers.map((signer) => ({
        ...signer,
        username: usernameOf(signer.userId),
        chainRootKeyId: rootOf(signer.userId),
      })),
    },
    inventory: m.inventory,
    ...sshFacts(m),
    ...adminFacts(m),
    addresses: m.addresses,
    services: m.services.map((service) => ({
      ...service,
      routes: attachedRoutes(m, service),
      users: m.grants.filter((g) => !g.revokedAt).length,
      mounted: service.mounted ?? null,
    })),
    // As Connect: the ended and revoked ones too.
    grants: m.grants.map(grantJson),
    pendingCommand: m.pendingCommand,
    routeHealth: m.services.flatMap((service) =>
      (service.routes ?? []).map((route) => ({
        routeId: route.routeId,
        health: "OK",
        reportedAt: iso(-60_000),
      })),
    ),
    reductions: m.reductions.map((r) => ({ ...r, machineId: m.id })),
    // GAP
    portalCertSupported: !m.os.toLowerCase().includes("windows"),
    connectedAt: m.online ? iso(-2 * HOUR) : null,
  };
}

const attachedRoutes = (m: MockMachine, service: MockMachine["services"][number]) => [
  ...(service.routes ?? []),
  ...routesOfService(m.id, service.name),
];

type MeshRule = {
  id: string;
  grantee: { type: string; id?: string; chainRootKeyId?: string };
  ports: "all" | { proto: string; from: number; to: number }[];
  startsAt: string;
  expiresAt?: string;
  idleExpiry?: number;
  sshAccounts?: string[];
  deviceKey?: string;
};
/**
 * Each machine's signed Mesh policy; none for lin-mbp. The first two lab
 * machines let the gateway reach 8888. On gpu1 李老師's 所有服務 lacks ollama and
 * 陳同學's SSH is not in the web terminal yet (both 尚未完成), and 王小明 has a port rule of its own, which only a signature stops.
 */
/**
 * `name`: the one it was signed for, `signer`: the key ID that signed it. After a rename, or once
 * the signer is revoked, it opens nothing until it is signed again.
 */
const meshPolicies = new Map<
  string,
  { version: number; hash: string; name: string; signer: string; grants: MeshRule[] }
>();
const signerRevoked = (m: MockMachine) => {
  const signer = meshPolicies.get(m.id)?.signer;
  return chainState.keys.some((key) => key.revokedAt && keyIdOf(key.publicKey) === signer);
};
const inMesh = (m: MockMachine) => meshPolicies.get(m.id)?.name === m.name && !signerRevoked(m);
const meshRule = (type: string, ports: MeshRule["ports"], more = {}): MeshRule => ({
  id: randomUUID(),
  grantee: { type },
  ports,
  // Policies carry whole seconds; the review refuses milliseconds.
  startsAt: policyTime(new Date()),
  ...more,
});
const tcp = (...ports: number[]) => ports.map((port) => ({ proto: "TCP", from: port, to: port }));
const labs = machines.filter((m) => m.kind === "LAB");
const personRule = (userId: string, ports: MeshRule["ports"], more = {}): MeshRule => ({
  ...meshRule("user", ports, { idleExpiry: 30, ...more }),
  grantee: { type: "user", id: userId, chainRootKeyId: rootOf(userId) ?? "" },
});
/** Grant IDs that ended for good, in either document: Connect takes none of them again. */
const retired = new Map<string, Set<string>>();
const retire = (m: MockMachine, id: string) =>
  retired.set(m.id, (retired.get(m.id) ?? new Set()).add(id));
/** The accounts Connect lets into the web terminal: given to an administrator, the owner or a share. */
function terminalScope(m: MockMachine): string[] {
  const { ssh, adminsAllowed } = policyDocument(m) as unknown as Pick<
    MockMachine,
    "ssh" | "adminsAllowed"
  >;
  if (!ssh.enabled || !ssh.portalCert) return [];
  const mapped = ssh.accountMap.flatMap(({ grantee, accounts }) =>
    accounts.filter(
      (account) =>
        grantee.id === m.owner.id ||
        m.grants.some(
          (g) =>
            !g.revokedAt &&
            !g.deviceKey &&
            g.grantee.id === grantee.id &&
            g.permissions.includes("SSH") &&
            g.sshAccounts.includes(account),
        ),
    ),
  );
  return [...new Set([...adminsAllowed.sshAccounts, ...mapped])];
}
for (const m of machines)
  if (m.name !== "lin-mbp")
    meshPolicies.set(m.id, {
      version: 1,
      name: m.name,
      // gpu1 by a computer, the rest by the Passkey: removing either stops machines.
      signer:
        m.kind === "PERSONAL" && m.owner.id !== me.id
          ? ""
          : keyIdOf((m.name === "gpu1" ? rootKey : passkey).publicKey),
      hash: b64(sha(`mesh ${m.name}`)),
      grants:
        m.kind === "LAB"
          ? [
              ...(labs.indexOf(m) < 2 ? [meshRule("gateway", tcp(8888))] : []),
              ...(terminalScope(m).length && m.name !== "gpu1"
                ? [meshRule("web-terminal", tcp(22), { sshAccounts: terminalScope(m) })]
                : []),
              ...(m.name === "gpu1"
                ? [
                    personRule(people.li.id, tcp(8888, 6006, 5432), { id: m.grants[1]!.id }),
                    personRule(people.wang.id, [{ proto: "TCP", from: 9000, to: 9010 }], {
                      startsAt: policyTime(new Date(Date.now() - 40 * 24 * HOUR)),
                    }),
                  ]
                : []),
              ...(m.name === "lab-nas"
                ? [
                    {
                      ...meshRule("role", tcp(445), { id: m.grants[0]!.id }),
                      grantee: { type: "role", id: roleId(10) },
                    },
                  ]
                : []),
              // Two roles only the rules name (as the CLI opens a port): no grant, so no name.
              ...(m.name === "gpu-h100"
                ? [10, 11].map((n) => ({
                    ...meshRule("role", tcp(445)),
                    grantee: { type: "role", id: roleId(n) },
                  }))
                : []),
              // The viewer's own share there: its services and login, as its grant says.
              ...(m.name === "lab-a100"
                ? [
                    personRule(me.id, tcp(8888, 22), {
                      id: m.grants[0]!.id,
                      sshAccounts: ["lin"],
                      expiresAt: policyTime(new Date(m.grants[0]!.expiresAt!)),
                    }),
                  ]
                : []),
            ]
          : [meshRule("owner-machines", "all")],
    });
/** The rules for one person or role that reach a joined computer of theirs (the bound one, when it is). */
const personRules = () =>
  machines.flatMap((to) =>
    (meshPolicies.get(to.id)?.grants ?? []).flatMap((rule) => {
      const { type, id } = rule.grantee;
      if ((type !== "user" && type !== "role") || !rule.ports.length) return [];
      // 成員 is everyone here, 管理員 me: as Connect, a rule also counts for me without a computer.
      const holds = (userId: string) =>
        type === "user" ? userId === id : id === roleId(10) || userId === me.id;
      const members = machines
        .filter(
          (m) =>
            m.kind === "PERSONAL" &&
            holds(m.owner.id) &&
            inMesh(m) &&
            (!rule.deviceKey || rule.deviceKey === keyIdOf(b64(sha(`${m.name} machine`)))),
        )
        .map((m) => m.id);
      const label =
        type === "user"
          ? usernameOf(id!)
          : id === roleId(10)
            ? "成員"
            : id === roleId(11)
              ? "管理員"
              : "";
      const mine = holds(me.id);
      return label && inMesh(to) && (members.length || mine)
        ? [{ to: to.id, rule, selector: { id: `rule-${rule.id}`, type, label, members, mine } }]
        : [];
    }),
  );
/** The ports of services a URL may use now (reductions folded in), as Connect limits the gateway. */
const publicPorts = (m: MockMachine) =>
  (policyDocument(m).services as unknown as MockMachine["services"])
    .filter((s) => s.publicRoute && s.protocol === "HTTP")
    .map((s) => s.port);
const gatewayPortsOf = (m: MockMachine) => {
  const ports = meshPolicies.get(m.id)?.grants.find((g) => g.grantee.type === "gateway")?.ports;
  return Array.isArray(ports) ? ports.map((range) => range.from) : [];
};
/** The next Mesh version: the signed rules, or a first proposal with the ports already public. */
function meshDraft(m: MockMachine) {
  const head = meshPolicies.get(m.id);
  const open = publicPorts(m);
  const ended = retired.get(m.id);
  const accounts = terminalScope(m);
  const terminal = (g: MeshRule) => {
    const kept = (g.sshAccounts ?? []).filter((name) => accounts.includes(name));
    return kept.length ? [{ ...g, sshAccounts: kept }] : [];
  };
  const grants = head
    ? head.grants.flatMap((g) => {
        if (ended?.has(g.id)) return [];
        if (g.grantee.type === "web-terminal") return terminal(g);
        if (g.grantee.type !== "gateway" || g.ports === "all") return [g];
        const ports = g.ports.filter((range) => open.includes(range.from));
        return ports.length ? [{ ...g, ports }] : [];
      })
    : [
        ...(m.kind === "PERSONAL" ? [meshRule("owner-machines", "all")] : []),
        ...(open.length ? [meshRule("gateway", tcp(...open))] : []),
        ...(accounts.length ? [meshRule("web-terminal", tcp(22), { sshAccounts: accounts })] : []),
        // The shares there already are proposed under their own IDs.
        ...m.grants
          .filter((g) => !g.revokedAt && (!g.expiresAt || Date.parse(g.expiresAt) > Date.now()))
          .map((g) => ({
            ...meshRule(
              g.grantee.type,
              [
                ...(g.permissions.includes("FORWARD")
                  ? m.services.map((s) => ({
                      proto: s.protocol === "UDP" ? "UDP" : "TCP",
                      from: s.port,
                      to: s.port,
                    }))
                  : []),
                ...(g.permissions.includes("SSH") ? tcp(22) : []),
              ],
              { id: g.id, idleExpiry: 30 },
            ),
            grantee: {
              ...g.grantee,
              ...(g.grantee.type === "user" && { chainRootKeyId: rootOf(g.grantee.id) ?? "" }),
            },
            ...(g.deviceKey && { deviceKey: g.deviceKey }),
            ...(g.permissions.includes("SSH") && { sshAccounts: g.sshAccounts }),
            ...(g.expiresAt && { expiresAt: policyTime(new Date(g.expiresAt)) }),
          })),
      ];
  return {
    type: "hsulab.machine-policy/2",
    machine: m.id,
    version: (head?.version ?? 0) + 1,
    ...(head && { prevHash: head.hash }),
    enrollment: {
      name: m.name,
      kind: m.kind,
      keyId: keyIdOf(b64(sha(`${m.name} machine`))),
      owner: m.owner.id,
    },
    grants,
  };
}

/** The next version, with active reductions folded in (as the real draft does). */
function policyDocument(m: MockMachine): JsonObject {
  const has = (kind: string) => m.reductions.some((r) => r.kind === kind);
  const targets = (kind: string) =>
    new Set(m.reductions.filter((r) => r.kind === kind).map((r) => r.target));
  const removed = targets("remove_service");
  const unpublished = targets("unpublish_route");
  return {
    type: "hsulab.machine-policy/1",
    machineId: m.id,
    machineKeyId: keyIdOf(b64(sha(`${m.name} machine`))),
    noiseKeyId: keyIdOf(b64(sha(`${m.name} noise`))),
    ownerUserId: m.owner.id,
    version: m.policyVersion + 1,
    prevHash: m.headHash,
    kind: m.kind,
    signers: m.signers.map((s) => ({ userId: s.userId, chainRootKeyId: rootOf(s.userId) ?? "" })),
    adminsAllowed: has("disable_admins") ? { tunnel: false, sshAccounts: [] } : m.adminsAllowed,
    ssh: {
      ...sshJson(m),
      enabled: m.ssh.enabled && !has("disable_ssh"),
      portalCert: m.ssh.portalCert && !has("disable_portal_cert"),
      sharedServer: has("disable_shared_server")
        ? { ...m.ssh.sharedServer, enabled: false }
        : m.ssh.sharedServer,
    },
    services: m.services
      .filter((s) => !removed.has(s.name))
      .map((s) => ({
        name: s.name,
        protocol: s.protocol,
        port: s.port,
        publicRoute: s.publicRoute && !unpublished.has(s.name),
      })),
    ownerAnyPort: true,
    // As Connect: a share stopped without a signature, or ended, is still named here.
    grants: m.grants.map((g) => {
      const out: JsonObject = {
        id: g.id,
        grantee: (g.grantee.type === "user"
          ? { ...g.grantee, chainRootKeyId: rootOf(g.grantee.id) ?? "" }
          : g.grantee) as JsonObject,
        permissions: g.permissions,
        sshAccounts: g.sshAccounts,
      };
      if (g.deviceKey) out.deviceKey = g.deviceKey;
      if (g.expiresAt) out.expiresAt = policyTime(new Date(g.expiresAt));
      return out;
    }),
    issuedAt: policyTime(new Date()),
  } as unknown as JsonObject;
}

function signable(document: JsonObject) {
  const bytes = Buffer.from(canonicalize(document));
  return { payload: b64(bytes), challenge: b64(sha(bytes)) };
}

const nameOf = (id: string) =>
  Object.values(people).find((p) => p.id === id)?.name ??
  (id === memberRole.id ? memberRole.name : "成員");

/** The daemon acknowledges an online machine's new version a moment later (PolicyResult). */
function acknowledge(m: MockMachine) {
  // MOCK_APPLY_MS: a slower daemon, to see 套用中… turn into 已生效 (or stay past 20 s).
  const delay = Number(process.env.MOCK_APPLY_MS ?? 1500);
  if (m.online)
    setTimeout(() => {
      m.appliedPolicyVersion = m.policyVersion;
      machineChanged(m.id, ["policy"]);
    }, delay);
}

/**
 * Portal's realtime stream (GET /api/v1/events) as the pages see it: Connect machine changes
 * (kind `connect`, P8) and nothing else. `POST /__mock/machine-event?name=gpu1&change=…` on the
 * Connect port changes a machine the way the daemon or relay would and sends the event.
 */
const streams = new Set<ServerResponse>();
let eventId = 0;
function machineChanged(machineId: string, kinds: string[]) {
  const frame = `id: ${++eventId}\nevent: connect\ndata: ${JSON.stringify({ machineId, kinds })}\n\n`;
  for (const stream of streams) stream.write(frame);
}

const history: Record<string, { version: number; summary: string; source: string; at: string }[]> =
  {};

function acceptPolicy(m: MockMachine, payload: string, summary = "設定變更") {
  const doc = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    version: number;
    services: MockMachine["services"];
    grants: {
      id: string;
      grantee: { type: "user" | "role"; id: string };
      permissions: string[];
      sshAccounts: string[];
      deviceKey?: string;
      expiresAt?: string;
    }[];
    ssh: MockMachine["ssh"];
    adminsAllowed: MockMachine["adminsAllowed"];
  };
  if (doc.version !== m.policyVersion + 1) return "policy_version_conflict";
  if (doc.grants.some((g) => retired.get(m.id)?.has(g.id))) return "grant_resurrected";
  if (doc.grants.some((g) => g.expiresAt && Date.parse(g.expiresAt) <= Date.now()))
    return "grant_expired";
  for (const old of m.grants) if (!doc.grants.some((g) => g.id === old.id)) retire(m, old.id);
  m.policyVersion = doc.version;
  m.headHash = b64(sha(Buffer.from(payload, "base64url")));
  m.services = doc.services.map((s) => ({
    ...m.services.find((old) => old.name === s.name),
    ...s,
  }));
  const known = new Map(m.grants.map((g) => [g.id, g]));
  m.grants = doc.grants.map((g) => {
    const old = known.get(g.id);
    // A new version may change a grant's accounts (set-ssh-account) or permissions.
    if (old)
      return {
        ...old,
        permissions: g.permissions,
        sshAccounts: g.sshAccounts,
        expiresAt: g.expiresAt ?? null,
      };
    return {
      ...g,
      grantee: { type: g.grantee.type, id: g.grantee.id },
      granteeName: nameOf(g.grantee.id),
      deviceLabel: g.deviceKey
        ? (requests.find((r) => r.requesterDevice.keyId === g.deviceKey)?.requesterDevice.label ??
          "MacBook Air")
        : undefined,
      expiresAt: g.expiresAt ?? null,
      createdAt: iso(),
      revokedAt: null,
      policyVersion: doc.version,
    };
  });
  m.ssh = doc.ssh;
  m.adminsAllowed = doc.adminsAllowed;
  // A version signed after the reductions clears them.
  m.reductions = [];
  (history[m.id] ??= []).unshift({ version: doc.version, summary, source: "signed", at: iso() });
  acknowledge(m);
  return null;
}

type Req = {
  id: string;
  machineId: string;
  requesterUserId: string;
  requester: typeof people.me;
  machineName: string;
  deviceKeyId: string;
  requesterDevice: { keyId: string; publicKey: string; label: string };
  permissions: string[];
  sshAccounts: string[];
  durationSec: number | null;
  reason: string;
  status: string;
  expiresAt: string;
  decidedAt: string | null;
  decidedBy?: typeof people.me;
  grantId: string | null;
  createdAt: string;
  incoming: boolean;
  /** While a denial can still be undone. */
  undoUntil?: string;
};
const device = (publicKey: string, label: string) => ({
  keyId: keyIdOf(publicKey),
  publicKey,
  label,
});
/** A computer's own key, which its ports are opened to (never its CLI's). */
const machineKeyOf = (name: string) => b64(sha(`${name} machine`));
const ownDevice = chainState.keys.find((key) => key.label === "gpu-duo") ?? rootKey;
const requests: Req[] = [
  {
    id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e51",
    machineId: machines[0]!.id,
    machineName: "gpu1",
    requesterUserId: people.wang.id,
    requester: people.wang,
    deviceKeyId: randomUUID(),
    requesterDevice: device(publicKeyFor("wang-x1"), "ThinkPad X1"),
    permissions: ["VIEW", "SSH"],
    sshAccounts: ["xiaoming", "shared"],
    durationSec: 14_400,
    reason: "跑 thesis 實驗，需要 GPU 1",
    status: "PENDING",
    expiresAt: iso(23 * HOUR),
    decidedAt: null,
    grantId: null,
    createdAt: iso(-HOUR),
    incoming: true,
  },
  // Services, from a computer of theirs that joined Connect: approved in both documents.
  {
    id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e56",
    machineId: machines.find((m) => m.name === "lab-a100")!.id,
    machineName: "lab-a100",
    requesterUserId: people.wang.id,
    requester: people.wang,
    deviceKeyId: randomUUID(),
    requesterDevice: device(machineKeyOf("xiaoming-pc"), "xiaoming-pc"),
    permissions: ["VIEW", "FORWARD"],
    sshAccounts: [],
    durationSec: 86_400,
    reason: "看 A100 上的訓練結果",
    status: "PENDING",
    expiresAt: iso(23 * HOUR),
    decidedAt: null,
    grantId: null,
    createdAt: iso(-HOUR),
    incoming: true,
  },
  {
    id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e52",
    machineId: machines[0]!.id,
    machineName: "gpu1",
    requesterUserId: people.wang.id,
    requester: people.wang,
    deviceKeyId: randomUUID(),
    requesterDevice: device(publicKeyFor("wang-mba"), "MacBook Air"),
    permissions: ["VIEW", "SSH"],
    sshAccounts: ["xiaoming"],
    durationSec: 14_400,
    reason: "debug 訓練腳本",
    status: "APPROVED",
    expiresAt: iso(20 * HOUR),
    decidedAt: iso(-HOUR),
    decidedBy: people.me,
    grantId: machines[0]!.grants[0]!.id,
    createdAt: iso(-2 * HOUR),
    incoming: true,
  },
  {
    id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e53",
    machineId: machines[4]!.id,
    machineName: "gpu2",
    requesterUserId: me.id,
    requester: people.me,
    deviceKeyId: ownDevice.id,
    requesterDevice: device(ownDevice.publicKey, ownDevice.label),
    permissions: ["VIEW", "FORWARD"],
    sshAccounts: [],
    durationSec: 86_400,
    reason: "用 jupyter 看資料集",
    status: "PENDING",
    expiresAt: iso(22 * HOUR),
    decidedAt: null,
    grantId: null,
    createdAt: iso(-2 * HOUR),
    incoming: false,
  },
  // Answered requests of the viewer's own: one still open, one refused.
  {
    id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e54",
    machineId: machines.find((m) => m.name === "lab-a100")!.id,
    machineName: "lab-a100",
    requesterUserId: me.id,
    requester: people.me,
    deviceKeyId: rootKey.id,
    requesterDevice: device(rootKey.publicKey, "MacBook Pro"),
    permissions: ["VIEW", "FORWARD", "SSH"],
    sshAccounts: ["lin"],
    durationSec: 14_400,
    reason: "訓練模型",
    status: "APPROVED",
    expiresAt: iso(20 * HOUR),
    decidedAt: iso(-HOUR),
    decidedBy: people.li,
    grantId: machines.find((m) => m.name === "lab-a100")!.grants[0]!.id,
    createdAt: iso(-2 * HOUR),
    incoming: false,
  },
  {
    id: "c1d2e3f4-a5b6-4c7d-8e9f-0a1b2c3d4e55",
    machineId: machines.find((m) => m.name === "gpu-h100")!.id,
    machineName: "gpu-h100",
    requesterUserId: me.id,
    requester: people.me,
    deviceKeyId: rootKey.id,
    requesterDevice: device(rootKey.publicKey, "MacBook Pro"),
    permissions: ["VIEW", "SSH"],
    sshAccounts: ["lin"],
    durationSec: 604_800,
    reason: "跑大模型",
    status: "DENIED",
    expiresAt: iso(20 * HOUR),
    decidedAt: iso(-HOUR),
    decidedBy: people.li,
    grantId: null,
    createdAt: iso(-3 * HOUR),
    incoming: false,
  },
];
/** Sync on purpose (list `.map`); words come from the same derivation the dashboard checks. */
const deviceWords = new Map<string, string>();
async function warmWords() {
  for (const r of requests)
    if (!deviceWords.has(r.requesterDevice.publicKey))
      deviceWords.set(
        r.requesterDevice.publicKey,
        (await keyWords(r.requesterDevice.publicKey)).join(" "),
      );
}
const grantEndOf = (r: Req) =>
  r.status === "APPROVED"
    ? (machines.find((m) => m.id === r.machineId)?.grants.find((g) => g.id === r.grantId)
        ?.expiresAt ?? null)
    : null;
const requestJson = ({
  incoming: _incoming,
  requester,
  decidedBy,
  undoUntil: _undoUntil,
  ...rest
}: Req) => ({
  ...rest,
  requesterDevice: {
    ...rest.requesterDevice,
    // MOCK_TAMPER_WORDS=1 serves wrong words, to see the approver's refusal.
    words:
      process.env.MOCK_TAMPER_WORDS === "1"
        ? "acid acorn acre acts afar affix"
        : (deviceWords.get(rest.requesterDevice.publicKey) ?? ""),
  },
  grantEndsAt: grantEndOf({ incoming: _incoming, requester, decidedBy, ...rest } as Req),
  requesterName: requester.id === me.id ? me.displayName : requester.name,
  requesterChainRootKeyId: rootOf(rest.requesterUserId),
  decidedByName: decidedBy ? (decidedBy.id === me.id ? me.displayName : decidedBy.name) : null,
});

const enrollment = {
  id: "e5f6a7b8-c9d0-4e1f-8a2b-3c4d5e6f7a81",
  userCode: "WDJBMJHTQA",
  name: "gpu3",
  kind: "PERSONAL" as "PERSONAL" | "LAB",
  machineKey: b64(sha("gpu3 machine")),
  noiseKey: b64(sha("gpu3 noise")),
  approved: false,
  /** The code lasts from the first look at it (MOCK_CODE_MS); null before. */
  endsAt: null as number | null,
};
const CODE_MS = Number(process.env.MOCK_CODE_MS ?? 9 * 60_000);
/** MOCK_SIGNERS: how many administrators sign a lab machine, for the length of its texts. */
const crowd = Array.from({ length: Math.max(0, Number(process.env.MOCK_SIGNERS ?? 2) - 2) }).map(
  (_, index) => ({ ...people.li, id: randomUUID(), name: `管理員 ${index + 3}` }),
);
const labSigners = () =>
  process.env.MOCK_SIGNERS === "1" ? [people.me] : [people.me, people.li, ...crowd];
const signersFor = (kind: "PERSONAL" | "LAB") =>
  (kind === "LAB" ? labSigners() : [people.me]).map((person) => ({
    userId: person.id,
    name: person.id === me.id ? me.displayName : person.name,
    chainRootKeyId: rootOf(person.id) || keyId(person.id),
  }));

// Shared-server account creations waiting for the person (I4). Expiry is 2 min on the real
// server; the mock keeps the pending one alive longer so the page can be reviewed.
const confirmations = [
  {
    id: "a0c0ffee-0000-4000-8000-000000000001",
    machineId: machines[0]!.id,
    account: "lin",
    status: "pending",
    code: null as string | null,
    expiresAt: iso(30 * 60_000),
    resultAt: null as string | null,
  },
  {
    id: "a0c0ffee-0000-4000-8000-000000000002",
    machineId: machines[0]!.id,
    account: "lin",
    status: "expired",
    code: null as string | null,
    expiresAt: iso(-60_000),
    resultAt: null as string | null,
  },
];
const removals = new Map<
  string,
  { removalId: string; documentHash: string; status: string; queuedAt: string; expiresAt: string }
>();
// Pending device links (PK-1): one waiting, one already linked, one expired.
type PendingLink = {
  code: string;
  kind?: "CLI" | "PASSKEY";
  credentialId?: string;
  label: string;
  publicKey: string;
  noiseKey: string;
  status: "PENDING" | "LINKED" | "EXPIRED";
  expiresAt: string;
  linkedAt: string | null;
};
const seedLinks = () =>
  [
    {
      code: "K7QM3-XPDAB",
      label: "實驗室 iMac",
      status: "PENDING" as const,
      expiresAt: iso(9 * 60_000),
    },
    {
      code: "R4TW9-HZNCE",
      label: "ThinkPad T14",
      status: "LINKED" as const,
      expiresAt: iso(-60_000),
    },
    {
      code: "M2CE8-VBAQR",
      label: "舊筆電",
      status: "EXPIRED" as const,
      expiresAt: iso(-5 * 60_000),
    },
  ].map((item): [string, PendingLink] => [
    item.code,
    {
      ...item,
      publicKey: b64(sha(`${item.code} cli`)),
      noiseKey: b64(sha(`${item.code} noise`)),
      linkedAt: item.status === "LINKED" ? iso(-3 * 60_000) : null,
    } satisfies PendingLink,
  ]);
const pendingLinks = new Map<string, PendingLink>(seedLinks());
// Browsers the sign-in Passkey authorized (PROTOCOL.md 12.3) and requests to another device.
type MockSessionKey = {
  id: string;
  keyId: string;
  label: string;
  issuedAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
};
const sessionKeys: MockSessionKey[] = [
  {
    id: randomUUID(),
    keyId: `sha256:${sha("ipad").toString("hex")}`,
    label: "HsuLab App · iPad",
    issuedAt: iso(-2 * 24 * HOUR),
    expiresAt: iso(28 * 24 * HOUR),
    lastUsedAt: iso(-3 * HOUR),
  },
];
let currentSessionKey: string | null = null;
type MockSigningRequest = {
  id: string;
  payload: string;
  documentKind: string;
  machineName?: string;
  deviceLabel: string;
  createdAt: string;
  expiresAt: string;
  status: "PENDING" | "SIGNED" | "DENIED" | "EXPIRED";
  signature?: unknown;
  chains?: unknown[];
};
const signingRequests = new Map<string, MockSigningRequest>();
/** The link Connect drafts for a pending key, at the current head (implicit root when empty). */
function pendingDraft(pending: PendingLink) {
  const emptyChain = chainState.keys.length === 0;
  const chainSeq = emptyChain ? 1 : chainState.keys.length;
  const prevHash = emptyChain ? "" : headHash();
  return {
    ...signable({
      type: "hsulab.device-link/1",
      userId: me.id,
      chainSeq,
      prevHash,
      newKey: {
        keyId: keyIdOf(pending.publicKey),
        type: pending.kind === "PASSKEY" ? "webauthn" : "ed25519",
        publicKey: pending.publicKey,
        label: pending.label,
      },
      ...(pending.kind === "PASSKEY" ? {} : { noiseKey: pending.noiseKey }),
      label: pending.label,
    }),
    chainSeq,
    prevHash,
    userId: me.id,
    emptyChain,
  };
}
let seq = 100;
let verifiedAt = Math.floor(Date.now() / 1000) - 2 * 3600;

// ---------------------------------------------------------------------------------------------

function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
) {
  res.writeHead(status, {
    "Content-Type": status >= 400 ? "application/problem+json" : "application/json",
    ...headers,
  });
  res.end(body === undefined ? "" : JSON.stringify(body));
}
const problem = (res: ServerResponse, status: number, code: string, extra: object = {}) =>
  send(res, status, { type: "about:blank", title: code, status, code, ...extra });

async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, unknown>) : {};
}

/** A JWT-shaped token (unsigned) so the dashboard can read `auth_time` as with the real P6. */
function token() {
  const now = Math.floor(Date.now() / 1000);
  const part = (value: object) => b64(Buffer.from(JSON.stringify(value)));
  return `${part({ alg: "ES256", kid: "mock" })}.${part({
    sub: me.id,
    aud: "https://connect.hsulab.net",
    auth_time: verifiedAt,
    iat: now,
    exp: now + 300,
  })}.bW9jaw`;
}
const authTimeOf = (req: IncomingMessage) => {
  try {
    const payload = (req.headers.authorization ?? "").split(".")[1] ?? "";
    return Number(JSON.parse(Buffer.from(payload, "base64url").toString()).auth_time);
  } catch {
    return 0;
  }
};

const streamKids = [
  `sha256:${sha("portal stream key 2026-11-29 emergency").toString("hex")}`,
  `sha256:${sha("portal stream key next").toString("hex")}`,
];

const portalPasskeys = [
  {
    id: randomUUID(),
    nickname: "iCloud 鑰匙圈",
    provider: { name: "iCloud 鑰匙圈", kind: "platform" },
    deviceType: "multiDevice",
    backedUp: true,
    createdAt: iso(-60 * 24 * HOUR),
    lastUsedAt: iso(-HOUR),
    credentialId: passkey.credentialId!,
    publicKey: passkey.publicKey,
    canSign: true,
  },
  {
    id: randomUUID(),
    nickname: "YubiKey 5C",
    provider: null,
    deviceType: "singleDevice",
    backedUp: false,
    createdAt: iso(-10 * 24 * HOUR),
    lastUsedAt: null,
    credentialId: b64(sha("credential-yubikey")),
    publicKey: b64(sha("yubikey")),
    canSign: true,
  },
];
// After portalPasskeys: the retired chain marks them.
if (process.env.MOCK_CHAIN === "retired") chainState.keys = retiredChain();
// MOCK_FRESH=1: a member's first sign-in (開始使用): no Passkey, no authenticator, nothing linked,
// no signer chain yet.
const fresh = process.env.MOCK_FRESH === "1";
if (fresh) {
  portalPasskeys.splice(0);
  chainState.keys = [];
}
let totpOn = !fresh;
const linkedIdentities: {
  provider: "github" | "discord";
  username: string;
  createdAt: string;
  lastUsedAt: null;
}[] = [];
// MOCK_PASSKEYS=unsigned: Passkeys Connect cannot verify (RS256, ML-DSA), for 「不支援簽署」.
if (process.env.MOCK_PASSKEYS === "unsigned")
  for (const item of portalPasskeys) item.canSign = false;

const mockApps = (
  [
    ["Jupyter", "https://notebook.example.test", true, -HOUR],
    ["GitLab", "https://git.example.test", false, -3 * HOUR],
    ["Grafana", "https://grafana.example.test", false, -26 * HOUR],
    ["Wiki", "https://wiki.example.test", false, null],
    // A member's own app without a category (成員的應用) and an admin one (未分類).
    ["王小明的筆記", "https://notes.example.test", false, null, "未分類", people.wang],
    ["範例應用", "https://sample.example.test", false, null, "未分類", null],
  ] as const
).map(([name, url, favorite, opened, category = "研究工具", owner = people.me], index) => ({
  id: `5d4c3b2a-1000-4000-8000-00000000000${index}`,
  slug: String(name).toLowerCase(),
  name,
  description: "",
  category,
  url,
  type: "BOOKMARK",
  favorite,
  lastOpenedAt: opened === null ? null : iso(Number(opened)),
  maintenance: null,
  iconId: null,
  links: [],
  owner: owner ? { kind: "person" as const, id: owner.id, name: owner.name } : null,
  section: category !== "未分類" ? "category" : owner === people.wang ? "member" : "uncategorized",
  sortOrder: index,
}));
/** Push devices the mock account has (the device setup adds this browser). */
const pushDevices: {
  id: string;
  endpoint: string;
  label: string;
  createdAt: string;
  lastSuccessAt: string | null;
  failing: boolean;
}[] = [];

/** 個人設定 › 通知設定's 「IT／基礎設施人員」 (MOCK_IT=off starts it off). */
let mockIt = process.env.MOCK_IT !== "off";
const mockArchived = new Set<string>(["9e8d7c6b-0000-4000-8000-000000000004"]);
const logChannel = (channel: string, result: string, reason: string | null = null) => ({
  channel,
  result,
  reason,
  at: result === "delivered" ? iso(-5 * 60_000) : null,
});
/** 通知紀錄: a few days of what was sent, with each channel's result. */
function mockLog(all: boolean, url: URL) {
  const recipients = [people.me, people.wang, people.li, people.chen];
  const rows = [
    [
      "alerts.system_alert",
      "系統告警",
      "NAS 備份超過 26 小時未完成",
      0,
      ["delivered", ["delivered"], null],
    ],
    [
      "security.new_sign_in",
      "新裝置登入",
      "新裝置登入：Safari · iOS",
      1,
      ["delivered", ["skipped", "no_device"], null],
    ],
    [
      "announcement.posted",
      "公告",
      "維護：週六 02:00 NAS 重新開機",
      2,
      ["delivered", ["delivered"], ["delivered"]],
    ],
    [
      "membership.user_created",
      "新帳號",
      "新帳號等待啟用：陳同學",
      0,
      ["delivered", ["failed", "push_rejected"], null],
    ],
    [
      "account.roles_changed",
      "角色變更",
      "你的角色已變更",
      3,
      ["delivered", ["pending"], ["skipped", "turned_off"]],
    ],
    [
      "mailbox.new_message",
      "新信件",
      "新信件 · 週會投影片",
      1,
      [["skipped", "turned_off"], ["delivered"], null],
    ],
    [
      "connect.access_request",
      "存取請求",
      "王小明 要求使用 gpu1",
      0,
      ["delivered", ["delivered"], null],
    ],
    [
      "system.nas_sync_error",
      "NAS 同步錯誤",
      "NAS 同步錯誤：chen",
      0,
      ["delivered", ["skipped", "archived"], null],
    ],
  ] as const;
  const person = url.searchParams.get("recipient");
  const topic = url.searchParams.get("topic");
  const channel = url.searchParams.get("channel");
  const items = Array.from({ length: 24 }, (_, index) => {
    const [key, label, title, who, [inbox, push, email]] = rows[index % rows.length]!;
    const recipient = recipients[(who + Math.floor(index / rows.length)) % recipients.length]!;
    const result = (value: unknown, name: string) => {
      if (value === null) return [];
      const [state, reason] = Array.isArray(value) ? value : [value, null];
      return [logChannel(name, state as string, (reason as string | null) ?? null)];
    };
    return {
      id: `7a000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
      topic: key,
      topicLabel: label,
      title,
      recipient: { id: recipient.id, username: recipient.username, displayName: recipient.name },
      createdAt: iso(-index * 5 * HOUR - 7 * 60_000),
      channels: [...result(inbox, "inbox"), ...result(push, "push"), ...result(email, "email")],
    };
  }).filter(
    (item) =>
      (all ? !person || item.recipient.id === person : item.recipient.id === people.me.id) &&
      (!topic || item.topic === topic) &&
      (!channel || item.channels.some((entry) => entry.channel === channel)),
  );
  return {
    items,
    nextCursor: null,
    topics: rows.map(([key, label]) => ({ key, label })),
  };
}

const mockNotifications = [
  {
    id: "9e8d7c6b-0000-4000-8000-000000000003",
    topic: "alerts.system_alert",
    category: "alerts",
    title: "已恢復：應用 Grafana 無法連線等 3 項",
    body: "以下告警都已解除：\n・應用 Grafana 無法連線\n・應用 Jupyter 無法連線\n・NAS 備份延遲",
    url: "/status",
    createdAt: iso(-10 * 60_000),
    readAt: null,
  },
  {
    id: "9e8d7c6b-0000-4000-8000-000000000001",
    topic: "alert.backup",
    category: "alerts",
    title: "NAS 備份超過 26 小時未完成",
    body: "最近一次成功備份是昨天 02:00。",
    url: "/status",
    createdAt: iso(-2 * HOUR),
    readAt: null,
  },
  {
    id: "9e8d7c6b-0000-4000-8000-000000000002",
    topic: "connect.request",
    category: "connect",
    title: "王小明 要求 gpu1 的 SSH",
    body: "「跑實驗」· 4 小時",
    url: "/connect/requests",
    createdAt: iso(-30 * 60_000),
    readAt: null,
  },
  {
    id: "9e8d7c6b-0000-4000-8000-000000000004",
    topic: "account.roles_changed",
    category: "account",
    title: "你的角色已變更",
    body: "管理員為你加上了「實驗室成員」。",
    url: "/account",
    createdAt: iso(-26 * HOUR),
    readAt: iso(-25 * HOUR),
  },
] as { id: string; category: string; readAt: string | null; [key: string]: unknown }[];

// Portal ----------------------------------------------------------------------------------------
const mockMail = [
  [
    "m-1",
    "mb-me",
    "王小明",
    "wang@lab.example.test",
    "週會投影片",
    "明天的週會投影片放在共用資料夾了，請先看第 3 頁的實驗結果。",
    -2,
  ],
  [
    "m-2",
    "mb-me",
    "GitHub",
    "noreply@github.example.test",
    "[hsulab/portal] CI 通過",
    "main 上的檢查都通過了。",
    -5,
  ],
  [
    "m-3",
    "mb-lab",
    "計算中心",
    "hpc@university.example.test",
    "GPU 叢集維護通知",
    "12/10 22:00–02:00 進行維護，期間無法提交工作。",
    -26,
  ],
].map(([id, mailboxId, name, address, subject, body, hours], index) => ({
  id,
  mailboxId,
  recipient: mailboxId === "mb-me" ? "lin@lab.example.test" : "lab@lab.example.test",
  from: { name, address },
  subject,
  receivedAt: new Date(Date.now() + Number(hours) * 3_600_000).toISOString(),
  body,
  html: null,
  attachments: [],
  remoteContentBlocked: false,
  read: index > 0,
  starred: false,
  archived: false,
  trashedAt: null,
  version: 1,
  stateVersion: 1,
  parseStatus: "parsed",
}));

const LATENCY_MS = Number(process.env.MOCK_LATENCY_MS ?? 0);
const WRITE_LATENCY_MS = Number(process.env.MOCK_WRITE_LATENCY_MS ?? 0);
createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname.replace(/^\/api\/v1/, "");
  // MOCK_LATENCY_MS: slow reads, to see the placeholders (the live stream stays immediate).
  if (LATENCY_MS && req.method === "GET" && path !== "/events")
    await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
  // MOCK_WRITE_LATENCY_MS: slow writes, to see a button stay pressed and its spinner wait 300 ms.
  if (WRITE_LATENCY_MS && req.method !== "GET" && req.method !== "HEAD")
    await new Promise((resolve) => setTimeout(resolve, WRITE_LATENCY_MS));
  if (path.startsWith("/admin/") || path.startsWith("/status/")) {
    let parsed: Record<string, unknown> | undefined;
    const reply = await adminMock(
      {
        path,
        method: req.method ?? "GET",
        url,
        req,
        json: async () => (parsed ??= await body(req)),
      },
      { me, people },
    );
    if (reply) return send(res, reply.status, reply.body);
  }
  if (url.pathname === "/__mock/announcements" && req.method === "POST") {
    announcementsState(url.searchParams.get("state"), { me, people });
    return send(res, 200, { ok: true });
  }
  if (path.startsWith("/announcements")) {
    let parsed: Record<string, unknown> | undefined;
    const reply = await announcementsMock(
      {
        path,
        method: req.method ?? "GET",
        url,
        req,
        json: async () => (parsed ??= await body(req)),
      },
      { me, people },
    );
    if (reply) return send(res, reply.status, reply.body);
  }
  const asGuest = (req.headers.cookie ?? "").includes("mock_as=guest");
  if (path.startsWith("/gateway/") || path.startsWith("/guest/")) {
    let parsed: Record<string, unknown> | undefined;
    const reply = await guestPublicMock(
      {
        path,
        method: req.method ?? "GET",
        url,
        req,
        json: async () => (parsed ??= await body(req)),
      },
      asGuest,
    );
    if (reply) return send(res, reply.status, reply.body);
  }
  if (path === "/events" && !asGuest) {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    res.flushHeaders();
    streams.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(ping);
      streams.delete(res);
    });
    return;
  }
  // 登出 (DEV ONLY): this browser becomes a guest; clear the mock_as cookie to sign in again.
  if (path === "/auth/logout" && req.method === "POST")
    return send(res, 200, { ok: true }, { "Set-Cookie": "mock_as=guest; Path=/; SameSite=Lax" });
  if (path === "/me" && asGuest) return send(res, 401, { error: "unauthorized" });
  if (path === "/me") return send(res, 200, { ...meNow(), tabBar });
  // The phone tab bar's choice (the real API validates the IDs; here, only the shape).
  if (path === "/me/tab-bar" && req.method === "PUT") {
    const input = await body(req);
    const tabs = Array.isArray(input.tabs) ? input.tabs.map(String) : [];
    if (
      (input.context !== "workspace" && input.context !== "console") ||
      ![0, 4].includes(tabs.length)
    )
      return send(res, 400, { error: "invalid_request" });
    tabBar[input.context] = tabs;
    return send(res, 200, tabBar);
  }
  // 帳號安全 › 授權的應用 (MOCK_CONSENTS=0: none yet).
  if (path === "/me/app-consents" && req.method === "GET") return send(res, 200, appConsents);
  const revokeConsent = /^\/me\/app-consents\/([^/]+)\/revoke$/.exec(path);
  if (revokeConsent && req.method === "POST") {
    const index = appConsents.findIndex((row) => row.applicationId === revokeConsent[1]);
    if (index < 0) return send(res, 404, { error: "not_found" });
    appConsents.splice(index, 1);
    return send(res, 200, { ok: true });
  }
  if (path === "/me/connect-token" && req.method === "POST")
    return send(res, 200, {
      access_token: token(),
      token_type: "Bearer",
      expires_in: 300,
      expires_at: iso(300_000),
      resource: "https://connect.hsulab.net",
    });
  if (path === "/me/reauth")
    return send(res, 200, {
      recentUntil: Date.now() / 1000 - verifiedAt < 300 ? iso(60_000) : null,
      passkey: stepUp === "passkey",
      email: me.email,
      mfa: !stepUp || stepUp === "totp" || stepUp === "passkey",
      strong,
      oauth: stepUp === "github" ? ["github"] : [],
    });
  if (path.startsWith("/auth/oauth/") && path.endsWith("/start") && req.method === "POST") {
    const input = await body(req);
    if (input.purpose !== "reauth") return send(res, 404, { error: "provider_not_configured" });
    strong = true;
    const back = typeof input.returnTo === "string" ? input.returnTo : "/";
    return send(res, 200, { url: new URL(back, ALLOWED_ORIGIN).href });
  }
  if (path === "/me/reauth/mfa/verify" && req.method === "POST") {
    strong = true;
    verifiedAt = Math.floor(Date.now() / 1000);
    return send(res, 200, { userId: me.id, recentUntil: iso(5 * 60_000) });
  }
  if (path === "/connect-bridge/stream-keys")
    return send(res, 200, {
      keys: streamKids.map((kid) => ({
        kty: "OKP",
        crv: "Ed25519",
        x: "AA",
        kid,
        alg: "EdDSA",
        use: "sig",
      })),
      memberKeys: [],
    });
  // NAS: an active member account with the password not set yet (see MOCK_NAS).
  const nas = process.env.MOCK_NAS;
  if (path === "/me/nas/folders" && req.method === "GET") {
    if (nas === "none") return send(res, 404, { error: "not_found" });
    if (nas === "disabled") return send(res, 403, { error: "nas_account_disabled" });
    if (nas === "down") return send(res, 503, { error: "nas_unavailable" });
    const folder = (name: string, description: string, access = "READ_WRITE") => ({
      name,
      description,
      access,
    });
    return send(res, 200, {
      folders: [
        folder("home", ""),
        ...(nas === "home"
          ? []
          : [
              folder("示範 影片", "拍攝原始檔", "READ_ONLY"),
              folder("example-assets", "對外發布的資料集與模型"),
              folder("example-datasets", "資料集與影片，不同步、不建索引", "READ_ONLY"),
              folder("example-scratch", ""),
              folder("docker", ""),
              folder("photo", "System default shared folder"),
              folder("web_packages", ""),
            ]),
      ],
    });
  }
  if (path === "/me/nas" && req.method === "GET")
    return send(res, 200, {
      configured: true,
      dsmUrl: "https://nas.example.test",
      smbPath: "\\\\nas.example.test\\home",
      connectMachineId: machines.find((m) => m.name === "lab-nas")?.id ?? null,
      account:
        nas === "none"
          ? null
          : {
              userId: me.id,
              username: "hsu_a_1",
              tier: "MEMBER",
              status: nas === "disabled" ? "DISABLED" : "ACTIVE",
              version: 2,
              passwordSetAt: nas === "password" ? iso(-24 * HOUR) : null,
              errorCode: null,
            },
    });
  // Setting the NAS password (no vault): any password of 16+ characters is accepted.
  if (path === "/me/nas/password-strength" && req.method === "POST") {
    const password = String((await body(req)).password ?? "");
    return send(res, 200, {
      score: password.length >= 16 ? 4 : 1,
      entropy: password.length * 4,
      acceptable: password.length >= 16,
    });
  }
  if (path === "/me/nas/password" && req.method === "PUT")
    return send(res, 200, {
      userId: me.id,
      username: "hsu_a_1",
      tier: "MEMBER",
      status: "ACTIVE",
      version: 3,
      passwordSetAt: iso(),
      errorCode: null,
    });
  if (path === "/me/onboarding")
    return send(res, 200, {
      version: 1,
      show: false,
      outcome: "dismissed",
      github: { organization: "example", invites: false },
      appRouteSuffix: null,
      appRouteInternalSuffix: null,
    });
  // 新增 Passkey (DEV ONLY): any credential becomes a new signing-capable Passkey.
  // With MOCK_STEP_UP the session is a recent email sign-in: it may add a Passkey but not remove one.
  if (/^\/me\/passkeys\/[^/]+\/revoke$/.test(path) && req.method === "POST" && stepUp && !strong)
    return send(res, 403, { error: "strong_factor_required" });
  // Never refused: a removed Passkey in the chain is then listed under 「已撤銷，機器仍會連線」.
  const revokedPasskey = /^\/me\/passkeys\/([^/]+)\/revoke$/.exec(path);
  if (revokedPasskey && req.method === "POST") {
    const index = portalPasskeys.findIndex((item) => item.id === revokedPasskey[1]);
    if (index < 0) return send(res, 404, { error: "not_found" });
    portalPasskeys.splice(index, 1);
    return send(res, 200, { ok: true });
  }
  if (path === "/me/passkeys/options" && req.method === "POST")
    return send(res, 200, {
      challengeId: randomUUID(),
      options: {
        challenge: b64(sha(randomUUID())),
        rp: { name: "HsuLab", id: "localhost" },
        user: { id: b64(sha(me.id)), name: me.username, displayName: me.displayName },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        timeout: 60_000,
      },
    });
  if (path === "/me/passkeys/verify" && req.method === "POST") {
    const n = portalPasskeys.length + 1;
    const created = {
      id: randomUUID(),
      nickname: null,
      provider: { name: "Google 密碼管理工具", kind: "platform" },
      deviceType: "multiDevice",
      backedUp: true,
      createdAt: iso(),
      lastUsedAt: null,
      credentialId: b64(sha(`credential-new-${n}`)),
      publicKey: b64(sha(`passkey-new-${n}`)),
      canSign: true,
    };
    portalPasskeys.push(created as unknown as (typeof portalPasskeys)[number]);
    return send(res, 200, created);
  }
  // Portal's signature on the link that adds a Passkey to the chain (PROTOCOL.md 12.36).
  if (/^\/me\/passkeys\/[^/]+\/chain-link$/.test(path) && req.method === "POST")
    return process.env.MOCK_MEMBER_KEY === "off"
      ? send(res, 503, { error: "member_key_not_configured" })
      : send(res, 200, {
          signature: { type: "portal", keyId: keyIdOf(b64(sha("member"))), signature: "bW9jaw" },
        });
  if (path === "/me/passkeys") {
    // MOCK_SLOW_PASSKEYS=<ms>: a slow read, to watch the loading frames.
    const delay = Number(process.env.MOCK_SLOW_PASSKEYS ?? 0);
    if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay));
    return send(res, 200, portalPasskeys);
  }
  if (path === "/me/mfa")
    return send(res, 200, {
      available: true,
      totpEnabled: totpOn,
      confirmedAt: totpOn ? iso(-HOUR) : null,
      recoveryCodesRemaining: totpOn ? 8 : 0,
    });
  if (path === "/me/mfa/totp/setup" && req.method === "POST")
    return send(res, 200, {
      secret: "JBSWY3DPEHPK3PXP",
      uri: "otpauth://totp/HsuLab:lin?secret=JBSWY3DPEHPK3PXP&issuer=HsuLab",
    });
  if (path === "/me/mfa/totp/confirm" && req.method === "POST") {
    totpOn = true;
    return send(res, 200, { codes: Array.from({ length: 8 }, (_, i) => `ABCD-EF${i}${i}`) });
  }
  if (path === "/me/identities") return send(res, 200, linkedIdentities);
  if (path === "/auth/oauth/providers")
    return send(res, 200, [
      { provider: "github", configured: true },
      { provider: "discord", configured: true },
    ]);
  if (path === "/me/cli-sessions" && req.method === "GET")
    return send(res, 200, { items: mockCliSessions });
  const cliSession = /^\/me\/cli-sessions\/([^/]+)\/(revoke|scope)$/.exec(path);
  if (cliSession && req.method === "POST" && cliSession[2] === "revoke") {
    const index = mockCliSessions.findIndex((session) => session.id === cliSession[1]);
    if (index < 0) return problem(res, 404, "not_found");
    mockCliSessions.splice(index, 1);
    return send(res, 200, { ok: true });
  }
  if (cliSession && req.method === "PUT" && cliSession[2] === "scope") {
    const input = await body(req);
    const session = mockCliSessions.find((item) => item.id === cliSession[1]);
    if (!session) return problem(res, 404, "not_found");
    if (input.scope !== "connect") return problem(res, 422, "validation_failed");
    session.scope = "connect";
    return send(res, 200, { scope: "connect" });
  }
  if (path === "/me/sessions") return send(res, 200, mockSessions);
  if (path === "/me/sessions/revoke-all" && req.method === "POST") {
    mockSessions.length = 0;
    return send(res, 200, { ok: true });
  }
  const revoking = /^\/me\/sessions\/([^/]+)\/revoke$/.exec(path);
  if (revoking && req.method === "POST") {
    const index = mockSessions.findIndex((session) => session.id === revoking[1]);
    if (index < 0) return send(res, 404, { error: "not_found" });
    mockSessions.splice(index, 1);
    return send(res, 200, { ok: true });
  }
  if (path === "/me/security/device-approval" && req.method === "GET")
    return send(res, 200, {
      enabled: true,
      thisDevice: mockSessions[0]?.acceptsSignInRequests ?? false,
    });
  if (path === "/me/sessions/current/sign-in-requests" && req.method === "PUT") {
    const input = await body(req);
    const current = mockSessions.find((session) => session.current);
    if (current) current.acceptsSignInRequests = input.accepts === true;
    return send(res, 200, { enabled: true, thisDevice: input.accepts === true });
  }
  const switching = /^\/me\/sessions\/([^/]+)\/sign-in-requests$/.exec(path);
  if (switching && req.method === "PUT") {
    const input = await body(req);
    const session = mockSessions.find((entry) => entry.id === switching[1]);
    if (!session || session.acceptsSignInRequests === null)
      return send(res, 404, { error: "not_found" });
    session.acceptsSignInRequests = input.accepts === true;
    return send(res, 200, { accepts: session.acceptsSignInRequests });
  }
  // Notification settings and push devices (the device setup's step 2). MOCK_PUSH=off: no keys.
  if (path === "/me/notification-preferences" && req.method === "PUT") {
    const input = await body(req);
    if (typeof input.it === "boolean") mockIt = input.it;
  }
  if (path === "/me/notification-preferences")
    return send(res, 200, {
      it: { available: me.roles.includes("admin"), enabled: mockIt },
      categories: [
        {
          category: "security",
          label: "帳號安全",
          hint: "",
          required: ["inbox"],
          unavailable: [],
          channels: { inbox: true, email: true, push: true },
        },
        {
          category: "announcements",
          label: "公告",
          hint: "成員與管理員發佈的更新、新功能、維護時間與請求",
          required: ["inbox"],
          unavailable: [],
          channels: { inbox: true, email: false, push: true },
        },
      ],
      quietHours: null,
      email: { available: true, verified: true },
      push: {
        publicKey:
          process.env.MOCK_PUSH === "off"
            ? null
            : "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U",
      },
      devices: pushDevices,
    });
  if (path === "/me/push-subscriptions" && req.method === "POST") {
    const input = await body(req);
    const endpoint = String(input.endpoint ?? "");
    const existing = pushDevices.find((device) => device.endpoint === endpoint);
    if (existing) return send(res, 200, { id: existing.id });
    const id = `push-${pushDevices.length + 1}`;
    pushDevices.push({
      id,
      endpoint,
      label: String(input.label ?? "瀏覽器"),
      createdAt: iso(0),
      lastSuccessAt: null,
      failing: false,
    });
    return send(res, 201, { id });
  }
  if (/^\/me\/push-subscriptions\/[^/]+\/test$/.test(path) && req.method === "POST")
    return send(res, 200, { sent: true });
  if (path === "/notifications/unread-count") return send(res, 200, { unread: 2 });
  if (path === "/me/notification-log") return send(res, 200, mockLog(false, url));
  if (path === "/admin/notification-log") return send(res, 200, mockLog(true, url));
  if (
    ["/notifications/archive", "/notifications/unarchive"].includes(path) &&
    req.method === "POST"
  ) {
    const ids = ((await body(req)).ids ?? []) as string[];
    for (const id of ids)
      if (path.endsWith("/unarchive")) mockArchived.delete(id);
      else mockArchived.add(id);
    return send(res, 200, { changed: ids.length });
  }
  if (path === "/notifications/archive-read" && req.method === "POST") {
    const read = mockNotifications.filter((item) => item.readAt && !mockArchived.has(item.id));
    for (const item of read) mockArchived.add(item.id);
    return send(res, 200, { changed: read.length });
  }
  if (path === "/notifications/read-count")
    return send(res, 200, {
      read: mockNotifications.filter((item) => item.readAt && !mockArchived.has(item.id)).length,
    });
  if (path === "/notifications") {
    // The overviews' unread notifications and firing alerts (console).
    const category = url.searchParams.get("category");
    const archived = url.searchParams.get("scope") === "archived";
    const items = mockNotifications
      .filter((item) => mockArchived.has(item.id) === archived)
      .filter((item) => !category || item.category === category)
      .map((item) => ({ ...item, archivedAt: mockArchived.has(item.id) ? iso(-HOUR) : null }));
    return send(res, 200, {
      items,
      nextCursor: null,
      unread: items.filter((i) => !i.readAt).length,
    });
  }
  // Overview reads (portal-console-ia review): small, made-up, shaped like the real contract.
  if (path === "/apps") return send(res, 200, mockApps);
  // The API's release (the dashboard's own is its build's; 開發版 here).
  if (path === "/version") return send(res, 200, { version: "v0.1.91" });
  // 收件匣: two mailboxes and a few messages (read-only; actions answer 404).
  if (path === "/mail/mailboxes")
    return send(res, 200, [
      {
        id: "mb-me",
        label: "個人",
        address: "lin@lab.example.test",
        kind: "personal",
        canManage: false,
        unread: 2,
      },
      {
        id: "mb-lab",
        label: "實驗室",
        address: "lab@lab.example.test",
        kind: "shared",
        canManage: true,
        unread: 1,
      },
    ]);
  if (path === "/mail/messages" && req.method === "GET")
    return send(res, 200, {
      items: mockMail,
      nextCursor: null,
      checkedAt: new Date().toISOString(),
    });
  if (/^\/mail\/messages\/[^/]+\/state$/.test(path) && req.method === "PATCH") {
    const found = mockMail.find(
      (message) => message.id === decodeURIComponent(path.split("/")[3] ?? ""),
    );
    if (!found) return send(res, 404, { error: "not_found" });
    const change = (await body(req)) as Partial<Record<"read" | "starred" | "archived", boolean>>;
    for (const key of ["read", "starred", "archived"] as const)
      if (typeof change[key] === "boolean") found[key] = change[key];
    found.stateVersion++;
    return send(res, 200, found);
  }
  if (path.startsWith("/mail/messages/") && req.method === "GET") {
    const found = mockMail.find(
      (message) => message.id === decodeURIComponent(path.split("/")[3] ?? ""),
    );
    return found ? send(res, 200, found) : send(res, 404, { error: "not_found" });
  }
  if (path === "/me/directory-settings") return send(res, 200, { showRecent: true });
  if (path === "/admin/apps")
    return send(
      res,
      200,
      mockApps.map((app, index) => ({
        ...app,
        managedBy: null,
        enabled: true,
        listed: true,
        requiresNasAccount: false,
        oidcClientId: null,
        roles: [],
        directoryRoles: ["member"],
        sortOrder: index,
        owner: index === 0 ? { kind: "person" as const, id: me.id, name: me.displayName } : null,
        ssoApplicationId: null,
        routeApplicationId: null,
        linkable: false,
        updatedAt: iso(-HOUR),
      })),
    );
  if (path === "/admin/app-categories") return send(res, 200, ["研究工具", "實驗室服務"]);
  if (path === "/admin/app-routes")
    return send(res, 200, {
      configured: true,
      wanAddress: null,
      wanConfigured: false,
      allowAnyUpstream: true,
      suffix: "apps.example.test",
      internalSuffix: "apps.example.test",
      roles: [{ key: "member", label: "成員" }],
      networks: [],
      routes: [],
      gateways: [],
      sync: {
        cursor: "1",
        configVersion: 4,
        configAt: iso(-HOUR),
        generation: 4,
        agents: [
          {
            agentId: "gw-1",
            online: true,
            appliedVersion: 4,
            accessGeneration: 4,
            lastSeenAt: iso(-60_000),
            lastError: null,
            routeErrors: [],
            agentVersion: "v0.1.85",
            outdated: false,
          },
          {
            agentId: "gw-2",
            online: false,
            appliedVersion: 3,
            accessGeneration: 3,
            lastSeenAt: iso(-3 * HOUR),
            lastError: null,
            routeErrors: [],
            agentVersion: null,
            outdated: false,
          },
        ],
        notServed: [],
      },
    });
  if (path === "/me/access-tokens")
    return send(res, 200, {
      routes: [],
      items: [
        {
          id: "7a1c0e2f-1111-4c2d-8e9f-0a1b2c3d4e5f",
          name: "notebook-sync",
          prefix: "hsl_ab12",
          kind: "PERSONAL",
          owner: { id: me.id, displayName: me.displayName, username: me.username },
          routes: [],
          scopes: ["GATEWAY"],
          rateLimit: null,
          directoryRateLimit: null,
          rotatedAt: null,
          previousValidUntil: null,
          expiresAt: iso(3 * 24 * HOUR),
          revokedAt: null,
          lastUsedAt: iso(-HOUR),
          useCount: 12,
          createdAt: iso(-20 * 24 * HOUR),
        },
      ],
    });
  if (path === "/status/network") return send(res,200,{state:"up",stepSeconds:300,incidents:[]});
  if (path === "/admin/status/waf/events") {
    const group=url.searchParams.get("group");
    const groups=group==="country"?["TW","US","JP","DE","BR","private"]:group==="rule"?["crowdsecurity/vpatch-env-access","930130","942100"]:["hsulab.net","portal.hsulab.net"];
    if(group)return send(res,200,{items:[],groups:groups.map((key,i)=>({key,total:120-i*20,blocked:65-i*13}))});
    return send(res,200,{items:[{time:Math.floor(Date.now()/1000),id:"710204ab-a431-41e5-9627-be0a00001234",cursor:1,country:"TW",ip:"192.0.2.1",method:"GET",site:"hsulab.net",path:"/__hsulab/waf-check/empty-fixture.env",headers:{"user-agent":"Browser"},blocked:true,protocol:"HTTP/1.1",rules:[{name:"crowdsecurity/vpatch-env-access",zones:["REQUEST_FILENAME"]}]}]});
  }
  if (path === "/admin/status/waf/policy") {
    if(req.method==="POST"){
      const input=await body(req);
      if(input.revision!==wafPolicy.revision)return send(res,409,{error:"waf_changed"});
      if(input.op==="groups"&&Array.isArray(input.block))wafPolicy.block=input.block;
      if(input.op==="revoke")wafPolicy.exceptions.splice(Number(input.index),1);
      if(input.op==="add")wafPolicy.exceptions.push({method:"GET",site:"hsulab.net",path:"/__hsulab/waf-check/empty-fixture.env",rule:input.rule,action:input.action,until:input.permanent?0:Math.floor(Date.now()/1000)+86400});
      wafPolicy.revision=String(Number(wafPolicy.revision)+1);
    }
    return send(res,200,wafPolicy);
  }
  if (path === "/admin/status/waf") {
    if(req.method==="POST"){
      const input=await body(req);
      if(input.revision!==String(wafRevision)) return send(res,409,{error:"waf_changed"});
      if(input.mode!=="monitor" && input.mode!=="protect" && input.mode!=="custom")return send(res,400,{error:"invalid_request"});
      wafMode=input.mode;wafRevision++;
    }
    return send(res,200,{mode:wafMode,revision:String(wafRevision),checked:620,blocked:0,tests:2,engine:true,observed:wafMode});
  }
  if (path === "/status/monitoring")
    return send(res, 200, {
      configured: true,
      checkedAt: iso(-30_000),
      historyEnd: iso(),
      historyStepSeconds: 3600,
      trendStepSeconds: 3600,
      services: [
        ["portal", "單一入口", "up", 60, "lab"],
        ["website", "實驗室網站", "up", 40, "lab"],
        ["route-jupyter", "Jupyter", "up", 50, "lab"],
        ["nas", "NAS", "down", null, "infrastructure"],
        ["route-grafana", "Grafana", "up", 30, "infrastructure"],
        ["mail", "信箱", "up", 9, "lab"],
        ["route-notes", "王小明的筆記", "up", 70, "member"],
        ["route-sample", "範例應用", "up", 70, "uncategorized"],
      ].map(([id, name, state, certDays, group]) => ({
        id,
        name,
        kind: String(id).startsWith("route-") ? "route" : "core",
        category: group === "infrastructure" ? "基礎建設" : group === "lab" ? "實驗室服務" : null,
        url: null,
        ingress: null,
        section: group === "member" || group === "uncategorized" ? group : "category",
        owner: group === "member" ? "王小明" : null,
        state,
        uptime: { day: 1, week: 0.999, month: 0.998 },
        latencyMs: 120,
        latencyP95Ms: 180,
        totalMs: 200,
        certExpiresAt: certDays === null ? null : iso(Number(certDays) * 24 * HOUR),
        history: [1, 1, 1],
        latencyTrend: [120, 110, 130],
      })),
    });
  if (path === "/admin/users")
    return send(res, 200, {
      items: [
        { ...me, roles: me.roles },
        {
          ...people.wang,
          displayName: people.wang.name,
          email: "wang@example.test",
          roles: ["member"],
          status: "ACTIVE",
        },
        {
          ...people.chen,
          displayName: people.chen.name,
          email: "chen@example.test",
          roles: ["member"],
          status: "PENDING",
        },
        {
          id: "b0b0b0b0-0000-4000-8000-00000000e2e0",
          username: "e2e-bot",
          name: "E2E 測試",
          displayName: "E2E 測試",
          email: "e2e-bot@automation.invalid",
          roles: ["member"],
          status: "ACTIVE",
          kind: "AUTOMATION",
        },
      ].map(({ id, username, displayName, email, roles, status, ...rest }, index) => ({
        id,
        username,
        displayName,
        email,
        roles,
        status,
        ...("kind" in rest ? { kind: rest.kind } : {}),
        passkeys: status === "ACTIVE" && username !== people.wang.username ? 1 : 0,
        createdAt: new Date(
          Date.parse("2026-09-01T08:00:00Z") + index * 86_400_000 * 20,
        ).toISOString(),
      })),
      total: 4,
      nextCursor: null,
    });
  if (path === "/admin/audit")
    return send(
      res,
      200,
      [
        ["auth.login", "session", "success", -5],
        ["app_route.update", "app_route", "success", -40],
        ["user.create", "user", "success", -120],
        ["auth.login", "session", "failure", -300],
      ].map(([action, targetType, outcome, minutes], index) => ({
        id: `0b6d3c1a-0000-4000-8000-00000000000${index}`,
        actorId: me.id,
        actorName: me.displayName,
        action,
        targetType,
        targetId: null,
        outcome,
        createdAt: iso(Number(minutes) * 60_000),
      })),
    );
  if (path === "/me/client-errors") return send(res, 204, undefined);
  return send(res, 404, { error: "not_found" });
}).listen(PORTAL_PORT, "127.0.0.1", () => console.log(`mock Portal on :${PORTAL_PORT}`));

// Connect ---------------------------------------------------------------------------------------
function sample(m: MockMachine, at: number) {
  const phase = at / 60_000;
  // Smooth load: a slow swell, a gentler ripple over minutes, a little jitter. Fast terms
  // sampled every 5 minutes read as a broken zigzag.
  const wave = (offset: number, amplitude: number, base: number) =>
    Math.max(
      0,
      Math.min(
        100,
        base +
          amplitude * Math.sin(phase / 180 + offset) +
          0.2 * amplitude * Math.sin(phase / 47 + 2 * offset) +
          0.6 * Math.sin(phase * 2.3 + offset),
      ),
    );
  const memory = Number((m.inventory.memory as JsonObject | undefined)?.totalBytes ?? 32 * GB);
  const threads = Number((m.inventory.cpu as JsonObject | undefined)?.threads ?? 8);
  const rx = Math.round(wave(4, 30, 45) * 260_000);
  const tx = Math.round(wave(5, 20, 25) * 45_000);
  // Protocol v0.4.1 readings. gpu-duo plays an older daemon: none of them. lab-a100 is a vGPU
  // like gpu-lab: temperature and power [N/A], the SM clock known. gpu-h100 has no swap.
  const legacy = m.name === "gpu-duo";
  const load = (minutes: number) =>
    Math.round(threads * (wave(minutes / 5, 12, 38) / 100) * 100) / 100;
  const interfaces: Record<string, [string, number, number][]> = {
    gpu1: [
      ["eno1", rx, tx],
      ["docker0", Math.round(tx * 0.6), Math.round(rx * 0.05)],
      ["tailscale0", Math.round(wave(6, 10, 12) * 9_000), Math.round(wave(7, 10, 8) * 3_000)],
    ],
    "lin-mbp": [
      ["en0", rx, tx],
      ["utun4", Math.round(rx * 0.2), Math.round(tx * 0.3)],
      ["bridge100", 0, 0],
    ],
  };
  const extras = legacy
    ? {}
    : {
        load1: load(1),
        load5: load(5),
        load15: load(15),
        swapUsedBytes:
          m.name === "gpu-h100" ? 0 : Math.round(memory * 0.02 * (wave(8, 20, 40) / 50)),
        swapTotalBytes: m.name === "gpu-h100" ? 0 : Math.min(memory / 4, 8 * GB),
        memoryCacheBytes: Math.round(memory * (wave(9, 3, 22) / 100)),
        interfaces: (interfaces[m.name] ?? [])
          .filter(([, inbound, outbound]) => inbound + outbound > 0)
          .map(([name, inbound, outbound]) => ({
            name,
            rxBytesPerSec: inbound,
            txBytesPerSec: outbound,
          })),
      };
  const gpuExtras = (gpu: JsonObject, index: number) => {
    if (legacy || gpu.vendor === "Apple") return {};
    if (m.name === "lab-a100") return { smClockMhz: 1785 };
    const busy = index === 0 ? wave(2, 6, 90) : wave(3 + index, 6, (index * 37) % 80);
    const limit = String(gpu.model).includes("H100") ? 700 : 450;
    return {
      temperatureCelsius: Math.round(38 + busy * 0.42),
      powerWatts: Math.round(limit * (0.12 + busy * 0.0085) * 10) / 10,
      powerLimitWatts: limit,
      smClockMhz: Math.round(1200 + busy * 13),
    };
  };
  return {
    ...extras,
    t: new Date(at).toISOString(),
    cpuPercent: wave(0, 18, 37),
    memoryUsedBytes: Math.round(memory * (wave(1, 6, 41) / 100)),
    gpus: ((m.inventory.gpus as JsonObject[] | undefined) ?? []).map((gpu, index) => ({
      // lab-a100 is a vGPU like gpu-lab: nvidia-smi answers "[N/A]", so only memory is sent.
      ...(m.name === "lab-a100"
        ? {}
        : {
            utilizationPercent:
              index === 0 ? wave(2, 6, 90) : wave(3 + index, 6, (index * 37) % 80),
          }),
      // A GPU without its own memory (Apple's unified memory) reports 0, like the daemon.
      memoryUsedBytes: gpu.memoryBytes
        ? Math.round(
            Number(gpu.memoryBytes) * (index === 0 ? 0.9 : ((index * 29) % 70) / 100 + 0.02),
          )
        : 0,
      ...gpuExtras(gpu, index),
    })),
    // Like the relay: mounts and used bytes; the sizes are in the inventory.
    disks: ((m.inventory.disks as JsonObject[] | undefined) ?? []).map((disk, index) => ({
      mount: disk.mount,
      usedBytes: Math.round(Number(disk.totalBytes) * (index === 0 ? 0.71 : 0.38)),
    })),
    networkRxBytesPerSec: rx,
    networkTxBytesPerSec: tx,
  };
}

let connectDown = process.env.MOCK_CONNECT_DOWN === "1";
let liveMode = process.env.MOCK_LIVE ?? "normal";

createServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", ALLOWED_ORIGIN);
  res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type, Last-Event-ID");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT");
  res.setHeader("Access-Control-Max-Age", "600");
  if (req.method === "OPTIONS") return send(res, 204, undefined);
  const url = new URL(req.url ?? "/", "http://localhost");
  const path = url.pathname.replace(/^\/api\/v1/, "");
  if (path === "/__mock/chain" && req.method === "POST") {
    const mode = url.searchParams.get("mode");
    retiredKeys.clear();
    chainState.keys =
      mode === "retired"
        ? retiredChain()
        : mode === "empty"
          ? []
          : mode === "cli"
            ? cliChain()
            : mode === "ended"
              ? endedChain()
              : [...defaultChain];
    for (const [code, link] of seedLinks()) pendingLinks.set(code, link);
    enrollment.approved = false;
    const created = machines.findIndex((item) => item.id === enrollment.id);
    if (created >= 0) machines.splice(created, 1);
    return send(res, 200, { keys: chainState.keys.length });
  }
  if (path === "/__mock/sign-request" && req.method === "POST") {
    const request = signingRequests.get(url.searchParams.get("id") ?? "");
    if (!request) return send(res, 404, {});
    Object.assign(request, {
      status: "SIGNED",
      signature: {
        type: "ed25519",
        keyId: keyIdOf(chainState.keys[0]?.publicKey ?? ""),
        signature: b64(sha("mock")),
      },
      chains: [],
    });
    return send(res, 200, { status: request.status });
  }
  if (path === "/__mock/handoff-key")
    return send(res, 200, { keyId: keyIdOf(pendingLinks.get("K7QM3-XPDAB")!.publicKey) });
  if (path === "/__mock/live" && req.method === "POST") {
    liveMode = url.searchParams.get("mode") ?? "normal";
    return send(res, 200, { live: liveMode });
  }
  // Another signer's CLI approves the viewer's newest request (`ports=1`: and opens its ports).
  if (path === "/__mock/approve-request" && req.method === "POST") {
    const request = requests.find((r) => !r.incoming && r.status === "PENDING");
    const m = machines.find((item) => item.id === request?.machineId);
    if (!request || !m) return problem(res, 404, "not_found");
    const expiresAt = request.durationSec ? iso(request.durationSec * 1000) : null;
    const grant = {
      id: randomUUID(),
      grantee: { type: "user" as const, id: me.id },
      granteeName: me.displayName,
      permissions: request.permissions,
      sshAccounts: request.sshAccounts,
      deviceKey: request.requesterDevice.keyId,
      deviceLabel: request.requesterDevice.label,
      expiresAt,
      createdAt: iso(),
      revokedAt: null,
      policyVersion: m.policyVersion,
    };
    m.grants.push(grant as never);
    m.permissions = request.permissions as never;
    if (url.searchParams.get("ports") === "1") {
      const head = meshPolicies.get(m.id);
      meshPolicies.set(m.id, {
        version: (head?.version ?? 0) + 1,
        name: m.name,
        signer: head?.signer ?? "",
        hash: b64(sha(randomUUID())),
        grants: [
          ...(head?.grants ?? []),
          personRule(me.id, tcp(8888), { id: grant.id, deviceKey: grant.deviceKey }),
        ],
      });
    }
    Object.assign(request, {
      status: "APPROVED",
      decidedAt: iso(),
      decidedBy: people.li,
      grantId: grant.id,
    });
    machineChanged(m.id, ["access"]);
    return send(res, 200, { id: request.id });
  }
  // The enrollment code starts over (`hsulab connect machine add --code` run again).
  if (path === "/__mock/code" && req.method === "POST") {
    enrollment.endsAt = null;
    return send(res, 200, { code: enrollment.userCode });
  }
  if (path === "/__mock/connect" && req.method === "POST") {
    connectDown = url.searchParams.get("state") === "down";
    return send(res, 200, { down: connectDown });
  }
  if (path === "/__mock/machine-event" && req.method === "POST") {
    const m = machines.find((item) => item.name === url.searchParams.get("name"));
    if (!m) return problem(res, 404, "not_found");
    const change = url.searchParams.get("change");
    let kinds = ["state"];
    if (change === "offline")
      Object.assign(m, { online: false, transport: null, lastOnlineAt: iso() });
    else if (change === "online")
      Object.assign(m, { online: true, transport: "quic", lastOnlineAt: iso() });
    else if (change === "transport") m.transport = m.transport === "quic" ? "tcp" : "quic";
    else if (change === "update") m.daemonVersion = m.latestVersion ?? m.daemonVersion;
    else if (change === "old") m.daemonVersion = "0.9.1";
    else if (change === "applied") {
      m.appliedPolicyVersion = m.policyVersion;
      kinds = ["policy"];
    } else return problem(res, 400, "change must be offline|online|transport|update|old|applied");
    machineChanged(m.id, kinds);
    return send(res, 200, { online: m.online, transport: m.transport, events: streams.size });
  }
  // Connect down (MOCK_CONNECT_DOWN=1, or POST /__mock/connect?state=down): every route 503s.
  if (connectDown) return problem(res, 503, "unavailable");
  if (path === "/healthz") return send(res, 200, { ok: true });
  if (!req.headers.authorization?.startsWith("Bearer ")) return problem(res, 401, "unauthorized");
  const parts = path.split("/").filter(Boolean);
  const byId = (id: string | undefined) => machines.find((m) => m.id === id);
  const post = req.method === "POST";

  if (path === "/me/authority-changes")
    return send(res, 200, {
      items: machines.flatMap((m) =>
        m.authorityChange?.status === "PENDING_ACCEPTANCE" &&
        m.authorityChange.target.userId === me.id
          ? [{ ...changeJson(m, m.authorityChange, true), machineName: m.name }]
          : [],
      ),
    });
  if (path === "/machines") return send(res, 200, { items: machines.map(machineJson) });
  // The member network: a few rule shapes, so the map shows fans, same-bank links and live flow.
  if (path === "/mesh-network") {
    const mine = machines.filter((m) => m.kind === "PERSONAL" && m.owner.id === me.id);
    const lab = machines.filter((m) => m.kind === "LAB");
    const admin = me.roles.includes("admin");
    // 陳同學's machine shares two ports with me and nothing else, so it has no page for me.
    const portsOnly = "e48ab329-0b5f-4c24-8398-2f7b5a9c6e87";
    return send(res, 200, {
      nodes: [
        {
          id: portsOnly,
          name: "chen-nas",
          kind: "PERSONAL",
          owner: "chen",
          address: "10.77.90.14",
          online: true,
          canOpen: false,
        },
        ...crowdNodes.map(({ ports: _, ...node }, n) => ({
          ...node,
          kind: "PERSONAL",
          address: `10.77.${3 + n}.${20 + n}`,
          canOpen: admin,
        })),
      ].concat(
        machines.map((m, i) => ({
          id: m.id,
          name: m.name,
          kind: m.kind,
          // As Connect: the username, not the name.
          owner: m.kind === "LAB" ? "" : m.owner.username,
          address: !inMesh(m) ? null : `10.77.${37 + ((i * 53) % 190)}.${11 + ((i * 97) % 230)}`,
          online: m.online,
          canOpen: admin || capabilitiesOf(m).includes("view_all"),
        })) as never,
      ),
      selectors: [
        { id: "me", type: "user", label: me.username, members: mine.map((m) => m.id), mine: true },
        ...personRules().map(({ selector }) => selector),
        { id: "mine", type: "owner-machines", label: "我的機器", members: mine.map((m) => m.id) },
        { id: "gpu", type: "group", label: "GPU 叢集", members: lab.slice(0, 3).map((m) => m.id) },
        { id: "terminal", type: "web-terminal", label: "網頁終端機", members: ["web-terminal"] },
        { id: "gateway", type: "gateway", label: "網址閘道", members: ["gateway"] },
      ],
      grants: [
        {
          to: portsOnly,
          selector: "me",
          ports: [
            { proto: "TCP", from: 8080, to: 8080 },
            { proto: "TCP", from: 9000, to: 9010 },
          ],
          ssh: false,
        },
        ...crowdNodes.flatMap(({ id, ports }) =>
          ports.length ? [{ to: id, selector: "me", ports, ssh: false }] : [],
        ),
        ...machines
          .filter((m) => m.name === "xiaoming-pc")
          .map((m) => ({ to: m.id, selector: "me", ports: "all", ssh: true })),
        ...mine.filter(inMesh).flatMap((m) => {
          const rule = meshPolicies
            .get(m.id)
            ?.grants.find((g) => g.grantee.type === "owner-machines");
          return rule
            ? [{ to: m.id, selector: "mine", ports: rule.ports, ssh: Boolean(rule.sshAccounts) }]
            : [];
        }),
        ...lab.slice(0, 3).map((m) => ({ to: m.id, selector: "gpu", ports: "all", ssh: false })),
        ...machines
          .filter((m) =>
            meshPolicies.get(m.id)?.grants.some((g) => g.grantee.type === "web-terminal"),
          )
          .map((m) => ({ to: m.id, selector: "terminal", ports: tcp(22), ssh: true })),
        // As Connect: a rule for a person is listed once it reaches a computer of theirs.
        ...personRules().map(({ to, selector, rule }) => ({
          to,
          selector: selector.id,
          ports: rule.ports,
          ssh: Boolean(rule.sshAccounts?.length),
        })),
        ...lab.slice(0, 1).map((m) => ({
          to: m.id,
          selector: "mine",
          ports: [{ proto: "TCP", from: 8888, to: 8888 }],
          ssh: false,
        })),
        // As Connect: a gateway port is listed only while a route uses its public service.
        ...machines.flatMap((m) => {
          const used = m.services.filter((s) => attachedRoutes(m, s).length).map((s) => s.port);
          const ports = gatewayPortsOf(m).filter(
            (port) => used.includes(port) && publicPorts(m).includes(port),
          );
          return ports.length
            ? [{ to: m.id, selector: "gateway", ports: tcp(...ports), ssh: false }]
            : [];
        }),
      ],
    });
  }
  if (path === "/mesh-network/live") {
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
    res.flushHeaders();
    const named = (name: string) => machines.find((m) => m.name === name && m.online)?.id;
    // Between two lab machines, from the file server to me, and from my desktop to a friend's.
    const pairs = [
      ["gpu1", "lab-a100", "lan", 36_000_000, 900_000],
      ["gpu-duo", "lab-nas", "lan", 400_000, 88_000_000],
      ["gpu-duo", "xiaoming-pc", "relay", 1_200_000, 30_000],
    ].flatMap(([a, b, path, tx, rx]) => {
      const [from, to] = [named(a as string), named(b as string)];
      return from && to ? [{ from, to, path, tx: tx as number, rx: rx as number }] : [];
    });
    let id = 0;
    const write = () => {
      const at = new Date().toISOString();
      const items = pairs.map(({ from, to, path, tx, rx }) => ({
        from,
        to,
        path,
        txBytes: 1_200 * tx + id * 2 * tx,
        rxBytes: 1_200 * rx + id * 2 * rx,
        txBps: tx * (1 + (id % 5) / 20),
        rxBps: rx,
        at,
      }));
      res.write(`id: ${++id}\nevent: traffic\ndata: ${JSON.stringify({ items })}\n\n`);
    };
    write();
    const timer = setInterval(write, 2000);
    req.on("close", () => clearInterval(timer));
    return;
  }
  if (path === "/machines/by-name") {
    const asked = url.searchParams.get("name") ?? "";
    const current = aliases[asked] ?? asked;
    const m = machines.find((item) => item.name === current);
    return m
      ? send(res, 200, { ...machineJson(m), redirectedFrom: current !== asked ? asked : null })
      : problem(res, 404, "not_found");
  }
  if (parts[0] === "machines" && parts[1]) {
    const m = byId(parts[1]);
    if (!m) return problem(res, 404, "not_found");
    const rest = parts.slice(2).join("/");
    if (rest === "") return send(res, 200, detailJson(m));
    const authority = /^authority-changes(?:\/([^/]+)(?:\/([a-z]+))?)?$/.exec(rest);
    if (authority) return authorityRoute(m, authority[1], authority[2], req, res);
    if (rest === "live") {
      if (liveMode === "forbidden") return problem(res, 403, "forbidden");
      if (liveMode === "offline") return problem(res, 503, "machine_unreachable");
      if (liveMode === "busy") {
        res.setHeader("Retry-After", "20");
        return problem(res, 429, "too_many_viewers");
      }
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store" });
      res.flushHeaders();
      let id = Number(req.headers["last-event-id"] ?? 0);
      const shape = (at: number) => {
        const value = sample(m, at);
        if (liveMode !== "bad") return value;
        const { t, ...others } = value;
        return { at: t, ...others };
      };
      const write = (at: number) =>
        res.write(`id: ${++id}\ndata: ${JSON.stringify(shape(at))}\n\n`);
      const keepalive = setInterval(() => res.write(": keepalive\n\n"), 5000);
      if (liveMode === "quiet") {
        req.on("close", () => clearInterval(keepalive));
        return;
      }
      // As Connect does: the latest stored (60-second) sample, then the daemon's 2-second ones;
      // the page reads the minutes before from /metrics. MOCK_LIVE=backfill sends a full window.
      const start = () => {
        const now = Date.now();
        if (liveMode === "backfill")
          for (let back = 149; back > 0; back--) write(now - back * 2000);
        else write(now - (now % 60_000));
        return setInterval(() => write(Date.now()), 2000);
      };
      let timer: ReturnType<typeof setInterval> | undefined;
      const delay = liveMode === "slow" ? setTimeout(() => (timer = start()), 6000) : undefined;
      if (!delay) timer = start();
      req.on("close", () => {
        clearInterval(timer);
        clearTimeout(delay);
        clearInterval(keepalive);
      });
      return;
    }
    if (rest === "metrics") {
      const end = m.online ? Date.now() : Date.parse(m.lastOnlineAt ?? iso());
      return send(res, 200, {
        range: "24h",
        samples: Array.from({ length: 1440 }, (_, index) =>
          sample(m, end - (1439 - index) * 60_000),
        ),
      });
    }
    if (rest === "policy/draft") {
      if (!relation(m).canSign) return problem(res, 403, "not_a_signer");
      if (url.searchParams.get("format") === "mesh") {
        const proposal = meshDraft(m);
        return send(res, 200, {
          machineId: m.id,
          version: proposal.version,
          prevHash: proposal.prevHash ?? "",
          address: "10.77.63.20",
          enrollmentChanged: meshPolicies.has(m.id) && meshPolicies.get(m.id)?.name !== m.name,
          signerRevoked: signerRevoked(m),
          ...signable(proposal as unknown as JsonObject),
        });
      }
      const doc = policyDocument(m);
      return send(res, 200, {
        machineId: m.id,
        version: doc.version,
        prevHash: m.headHash,
        ...signable(doc),
        signers: (doc.signers as JsonObject[]) ?? [],
        chains: wholeChain(),
      });
    }
    if (rest === "policy" && post) {
      const envelope = await body(req);
      const mesh = JSON.parse(
        Buffer.from(String(envelope.payload), "base64url").toString("utf8"),
      ) as ReturnType<typeof meshDraft>;
      if (mesh.type === "hsulab.machine-policy/2") {
        if (mesh.version !== (meshPolicies.get(m.id)?.version ?? 0) + 1)
          return problem(res, 409, "mesh_head_changed");
        const open = publicPorts(m);
        const asked = mesh.grants.find((g) => g.grantee.type === "gateway")?.ports ?? [];
        // The gateway only ever reaches a service that is public already.
        if (asked === "all" || asked.some((range) => !open.includes(range.from)))
          return problem(res, 422, "mesh_policy_invalid");
        const names = mesh.grants.find((g) => g.grantee.type === "web-terminal")?.sshAccounts ?? [];
        if (names.some((name) => !terminalScope(m).includes(name)))
          return problem(res, 422, "mesh_policy_invalid");
        if (mesh.grants.some((g) => retired.get(m.id)?.has(g.id)))
          return problem(res, 422, "grant_revoked");
        for (const old of meshPolicies.get(m.id)?.grants ?? [])
          if (!mesh.grants.some((g) => g.id === old.id)) retire(m, old.id);
        const hash = b64(sha(Buffer.from(String(envelope.payload), "base64url")));
        const live = chainState.keys.filter((key) => !key.revokedAt && key.kind !== "MACHINE");
        const signed = (envelope.signatures as { keyId: string }[] | undefined)?.[0]?.keyId;
        // This browser's own key signs for the Passkey that authorized it.
        const by =
          live.find((key) => keyIdOf(key.publicKey) === signed) ??
          live.find((key) => key.kind === "PASSKEY");
        meshPolicies.set(m.id, {
          version: mesh.version,
          hash,
          name: m.name,
          signer: by ? keyIdOf(by.publicKey) : "",
          grants: mesh.grants,
        });
        machineChanged(m.id, ["access"]);
        return send(res, 201, { machineId: m.id, version: mesh.version, headHash: hash });
      }
      const refused = acceptPolicy(m, String(envelope.payload));
      if (refused)
        return problem(res, refused === "policy_version_conflict" ? 409 : 422, refused, {
          currentVersion: m.policyVersion,
          currentHeadHash: m.headHash,
        });
      return send(res, 201, { machineId: m.id, version: m.policyVersion, headHash: m.headHash });
    }
    if (rest === "policy/history")
      return send(res, 200, {
        items: [
          ...(history[m.id] ?? []).map((entry) => ({
            version: entry.version,
            signedAt: entry.at,
            signerName: me.displayName,
            signerDevice: "iCloud 鑰匙圈 Passkey",
            source: entry.source,
            summary: entry.summary,
            headHash: m.headHash,
          })),
          {
            version: m.policyVersion - (history[m.id]?.length ?? 0),
            signedAt: iso(-HOUR),
            signerName: "林小華",
            signerDevice: "iCloud 鑰匙圈 Passkey",
            source: "signed",
            summary: "新增 SSH 給 王小明（4 小時）",
            headHash: b64(sha("v-0")),
          },
          {
            version: m.policyVersion - (history[m.id]?.length ?? 0) - 1,
            signedAt: iso(-5 * 24 * HOUR),
            signerName: "",
            signerDevice: "",
            source: "local_reset",
            summary: "",
            headHash: b64(sha("v-1")),
          },
          {
            version: m.policyVersion - (history[m.id]?.length ?? 0) - 2,
            signedAt: iso(-9 * 24 * HOUR),
            signerName: "李老師",
            signerDevice: "實驗室桌機",
            source: "signed",
            summary: "開啟入口憑證登入",
            headHash: b64(sha("v-2")),
          },
        ],
      });
    if (rest === "reductions" && post) {
      const input = await body(req);
      const reduction = {
        id: randomUUID(),
        kind: String(input.kind),
        target: String(input.target ?? ""),
        serverTime: policyTime(new Date()),
        seq: ++seq,
      };
      const same = m.reductions.find(
        (r) => r.kind === reduction.kind && r.target === reduction.target,
      );
      if (same) return send(res, 201, { ...same, machineId: m.id });
      m.reductions.push(reduction);
      return send(res, 201, { ...reduction, machineId: m.id });
    }
    if (parts[2] === "grants" && parts[4] === "revoke" && post) {
      const grant = m.grants.find((g) => g.id === parts[3]);
      if (!grant) return problem(res, 404, "not_found");
      if (grant.revokedAt) return problem(res, 409, "grant_revoked");
      grant.revokedAt = iso();
      retire(m, grant.id);
      return send(res, 200, grantJson(grant));
    }
    if (rest === "commands" && post) {
      const command = await body(req);
      if (m.pendingCommand) return problem(res, 409, "command_pending");
      m.pendingCommand = m.online
        ? null
        : { id: randomUUID(), kind: String(command.kind), createdAt: iso() };
      return send(res, 202, { id: randomUUID(), kind: command.kind, queued: !m.online });
    }
    if (parts[2] === "commands" && parts[4] === "cancel" && post) {
      if (m.online) return problem(res, 409, "command_in_flight");
      m.pendingCommand = null;
      return send(res, 200, { id: parts[3], canceled: true });
    }
    if (rest === "settings" && req.method === "PATCH") {
      m.autoUpdate = (await body(req)).autoUpdate === true;
      return send(res, 200, { autoUpdate: m.autoUpdate });
    }
    if (rest === "rename" && post) {
      const next = String((await body(req)).name);
      if (machines.some((item) => item.name === next))
        return problem(res, 409, "machine_name_taken");
      aliases[m.name] = next;
      const previousName = m.name;
      m.name = next;
      machineChanged(m.id, ["access"]);
      return send(res, 200, { id: m.id, name: next, previousName });
    }
    if (rest === "deletion")
      return send(res, 200, {
        machineId: m.id,
        routes: m.services.flatMap((s) => (s.routes ?? []).map((r) => ({ ...r, service: s.name }))),
        grants: m.grants.filter((g) => !g.revokedAt).map(grantJson),
        localAccounts: m.localAccounts.map(({ username, homeBytes }) => ({ username, homeBytes })),
        online: m.online,
        lastSeenAt: m.lastOnlineAt,
        // GAP
        openSessions: m.grants.length ? 2 : 0,
      });
    if (rest === "delete" && post) {
      const input = await body(req);
      if (input.confirmName !== m.name) return problem(res, 422, "confirm_mismatch");
      const removal = input.accountRemovalId
        ? removals.get(String(input.accountRemovalId))
        : undefined;
      if (input.accountRemovalId && !removal) return problem(res, 409, "account_removal_unknown");
      if (input.accounts === "queue" && !removal)
        return problem(res, 422, "account_removal_required");
      if (removal?.status === "queued" && input.accounts !== "queue")
        return problem(res, 409, "account_removal_pending");
      if (removal && removal.status !== "queued" && removal.status !== "succeeded")
        return problem(res, 409, "account_removal_not_done");
      machines.splice(machines.indexOf(m), 1);
      return send(res, 200, {
        machineId: m.id,
        removedRoutes: m.services.flatMap((service) => service.routes ?? []).length,
        revokedGrants: m.grants.length,
        accountsQueued: removal?.status === "queued",
      });
    }
    if (rest === "accounts") return send(res, 200, { items: m.localAccounts });
    if (rest === "account-removals" && post) {
      const envelope = await body(req);
      const doc = JSON.parse(Buffer.from(String(envelope.payload), "base64url").toString()) as {
        removalId: string;
        accounts: { username: string }[];
      };
      if (removals.has(doc.removalId)) return problem(res, 409, "removal_replayed");
      const removal = {
        removalId: doc.removalId,
        documentHash: b64(sha(Buffer.from(String(envelope.payload), "base64url"))),
        status: "queued",
        queuedAt: iso(),
        expiresAt: iso(24 * HOUR),
      };
      removals.set(doc.removalId, removal);
      if (m.online)
        setTimeout(() => {
          removal.status = "succeeded";
          const gone = new Set(doc.accounts.map((account) => account.username));
          m.localAccounts = m.localAccounts.filter((account) => !gone.has(account.username));
        }, 2500);
      return send(res, 202, { ...removal, online: m.online });
    }
    if (parts[2] === "account-removals" && parts[3]) {
      const removal = removals.get(parts[3]);
      if (!removal) return problem(res, 404, "not_found");
      return send(res, 200, {
        ...removal,
        errorCode: null,
        resultAt: removal.status === "queued" ? null : iso(),
      });
    }
    if (parts[2] === "account-confirmations" && parts[3]) {
      const confirmation = confirmations.find((c) => c.id === parts[3] && c.machineId === m.id);
      if (!confirmation) return problem(res, 404, "not_found");
      if (parts[4] === "approve" && post) {
        if (confirmation.status === "expired") return problem(res, 409, "confirmation_expired");
        if (confirmation.status !== "pending") return problem(res, 409, "confirmation_not_pending");
        confirmation.status = "approved";
        setTimeout(() => {
          confirmation.status = "created";
          confirmation.resultAt = iso();
        }, 2500);
        return send(res, 202, {
          id: confirmation.id,
          status: "approved",
          expiresAt: confirmation.expiresAt,
          online: m.online,
        });
      }
      const { machineId: _machine, ...rest } = confirmation;
      return send(res, 200, rest);
    }
    if (rest === "machine-links" && post) {
      const link = await body(req);
      const doc = JSON.parse(Buffer.from(String(link.payload), "base64url").toString()) as {
        newKey: { keyId: string };
      };
      return send(res, 201, { machineId: m.id, keyId: doc.newKey.keyId });
    }
    if (rest === "portal-key-pins" && post) {
      const pin = await body(req);
      const doc = JSON.parse(Buffer.from(String(pin.payload), "base64url").toString()) as {
        kids: string[];
        issuedAt: string;
      };
      m.needsPortalKeyRepin = false;
      return send(res, 202, { issuedAt: doc.issuedAt, kids: doc.kids, online: m.online });
    }
    if (rest === "activity") {
      const kinds = ["SSH", "FORWARD", "ROUTE"] as const;
      // Many rows over several days: index 0 and 1 are still going, every fourth one has no
      // known device, every fifth moved no bytes.
      const items = Array.from({ length: 60 }, (_, index) => ({
        id: `act-${index}`,
        at: iso(-(index * 3 + 0.2) * HOUR),
        kind: kinds[index % 3],
        person: index % 2 ? "王小明" : "陳同學",
        service: index % 3 === 1 ? "jupyter" : index % 3 === 2 ? "jupyter.hsulab.net" : null,
        device: index % 4 === 3 ? null : keyId(index % 2 ? "wang-mba" : "chen-x1"),
        deviceLabel: index % 4 === 3 ? null : index % 2 ? "MacBook Air" : "ThinkPad X1",
        // Every sixth SSH login is an administrator's, as root (PROTOCOL.md 12.28).
        grantId: index % 6 === 0 ? "admin" : null,
        account: index % 3 === 0 ? (index % 6 === 0 ? "root" : "chen") : null,
        durationSec: index < 2 ? null : 600 + index * 300,
        bytesIn: index % 5 === 4 ? 0 : 12_000_000 + index * 3_000_000,
        bytesOut: index % 5 === 4 ? 0 : 2_000_000 + index * 500_000,
      }));
      return send(res, 200, { items, next: null });
    }
  }
  if (parts[0] === "me" && parts[1] === "mounts" && req.method === "PUT") {
    const m = byId(parts[2]);
    const service = m?.services.find((s) => s.name === parts[3]);
    if (!m || !service) return problem(res, 404, "not_found");
    service.mounted = (await body(req)).enabled === true;
    return send(res, 200, { machineId: m.id, service: service.name, enabled: service.mounted });
  }
  if (path === "/requests" || parts[0] === "requests") await warmWords();
  if (path === "/requests" && !post) {
    const incoming = url.searchParams.get("role") === "incoming";
    return send(res, 200, {
      items: requests.filter((r) => r.incoming === incoming).map(requestJson),
    });
  }
  if (path === "/requests" && post) {
    const input = await body(req);
    const m = byId(String(input.machineId));
    // As Connect: refused only when every permission is held already for as long as asked.
    const held = (m?.grants ?? []).filter((g) => g.grantee.id === me.id && !g.revokedAt);
    const seconds = input.durationSec as number | null;
    const end = seconds === null ? Infinity : Date.now() + seconds * 1000;
    const gains = (input.permissions as string[]).some((permission) => {
      const ends = held
        .filter((g) => g.permissions.includes(permission as "VIEW"))
        .map((g) => (g.expiresAt ? Date.parse(g.expiresAt) : Infinity));
      return !ends.length || (process.env.MOCK_EXTEND !== "0" && end > Math.max(...ends));
    });
    if (!gains) return problem(res, 409, "already_granted");
    if (requests.some((r) => !r.incoming && r.machineId === m?.id && r.status === "PENDING"))
      return problem(res, 409, "request_pending");
    const asked = chainState.keys.find((key) => key.id === input.deviceKeyId && !key.revokedAt);
    if (!asked) return problem(res, 422, "device_key_unknown");
    if (asked.kind === "PASSKEY") return problem(res, 422, "device_key_unsupported");
    const created: Req = {
      id: randomUUID(),
      machineId: String(input.machineId),
      machineName: m?.name ?? "",
      requesterUserId: me.id,
      requester: people.me,
      deviceKeyId: asked.id,
      requesterDevice: device(asked.publicKey, asked.label),
      permissions: input.permissions as string[],
      sshAccounts: (input.sshAccounts as string[]) ?? [],
      durationSec: (input.durationSec as number | null) ?? null,
      reason: String(input.reason),
      status: "PENDING",
      expiresAt: iso(24 * HOUR),
      decidedAt: null,
      grantId: null,
      createdAt: iso(),
      incoming: false,
    };
    requests.unshift(created);
    await warmWords();
    return send(res, 201, requestJson(created));
  }
  if (parts[0] === "requests" && parts[1] && post) {
    const request = requests.find((r) => r.id === parts[1]);
    if (!request) return problem(res, 404, "not_found");
    // 拒絕 with 10 s of 復原 (the requester is told only after the window).
    if (parts[2] === "undo-deny") {
      // Connect c68f726: request_not_denied, not_the_decider, undo_expired, then PENDING.
      if (request.status !== "DENIED") return problem(res, 409, "request_not_denied");
      if (request.decidedBy?.id !== people.me.id) return problem(res, 403, "not_the_decider");
      if (!request.undoUntil || Date.parse(request.undoUntil) < Date.now())
        return problem(res, 409, "undo_expired");
      Object.assign(request, { status: "PENDING", decidedAt: null, decidedBy: undefined });
      request.undoUntil = undefined;
      return send(res, 200, { ...requestJson(request), undoUntil: null });
    }
    if (request.status !== "PENDING") return problem(res, 409, "request_not_pending");
    if (Date.parse(request.expiresAt) <= Date.now()) return problem(res, 409, "request_expired");
    if (parts[2] === "approve") {
      const policy = (await body(req)).policy as { payload: string };
      const m = byId(request.machineId)!;
      // As Connect: SSH is answered by the person's share (PROTOCOL.md 12.32), the rest by a new
      // grant that names the requested key (BE-1).
      const signed = JSON.parse(Buffer.from(policy.payload, "base64url").toString()) as {
        grants?: {
          id: string;
          grantee: { id: string };
          deviceKey?: string;
          permissions: string[];
          sshAccounts: string[];
          expiresAt?: string;
        }[];
      };
      const theirs = m.grants.filter(
        (g) =>
          g.grantee.id === request.requesterUserId &&
          !g.deviceKey &&
          !g.revokedAt &&
          (!g.expiresAt || Date.parse(g.expiresAt) > Date.now()),
      );
      const ssh = request.permissions.includes("SSH");
      const share = signed.grants?.find(
        (g) =>
          g.grantee.id === request.requesterUserId && !g.deviceKey && g.permissions.includes("SSH"),
      );
      if (ssh && !share) return problem(res, 422, "grant_missing");
      if (ssh && share) {
        const may = (of: string[], values: string[]) => values.every((item) => of.includes(item));
        const limit = Math.max(
          request.durationSec === null ? Infinity : Date.now() + request.durationSec * 1000,
          ...theirs.map((g) => (g.expiresAt ? Date.parse(g.expiresAt) : Infinity)),
        );
        const accounts = [...request.sshAccounts, ...theirs.flatMap((g) => g.sshAccounts)];
        if (
          !share.sshAccounts.length ||
          !may(
            ["VIEW", ...request.permissions, ...theirs.flatMap((g) => g.permissions)],
            share.permissions,
          ) ||
          (request.sshAccounts.length > 0 &&
            (!may(accounts, share.sshAccounts) ||
              !share.sshAccounts.some((name) => request.sshAccounts.includes(name)))) ||
          (share.expiresAt ? Date.parse(share.expiresAt) : Infinity) > limit
        )
          return problem(res, 422, "grant_mismatch");
      }
      const known = new Set(m.grants.map((g) => g.id));
      const added = (signed.grants ?? []).filter(
        (g) => !known.has(g.id) && g.grantee.id === request.requesterUserId,
      );
      if (!ssh && added.length === 0) return problem(res, 422, "grant_missing");
      if (!ssh && added.some((g) => g.deviceKey !== request.requesterDevice.keyId))
        return problem(res, 422, "device_key_mismatch");
      if (acceptPolicy(m, policy.payload, `核准 ${request.requester.name} 的請求`))
        return problem(res, 409, "policy_version_conflict", {
          currentVersion: m.policyVersion,
          currentHeadHash: m.headHash,
        });
      const grant =
        share && ssh ? m.grants.find((g) => g.id === share.id)! : m.grants[m.grants.length - 1]!;
      Object.assign(request, {
        status: "APPROVED",
        decidedAt: iso(),
        decidedBy: people.me,
        grantId: grant.id,
      });
    } else
      Object.assign(request, {
        status: parts[2] === "deny" ? "DENIED" : "CANCELLED",
        decidedAt: iso(),
        decidedBy: people.me,
        undoUntil: parts[2] === "deny" ? iso(10_000) : undefined,
      });
    const { undoUntil: _undo, ...shown } = requestJson(request) as Record<string, unknown>;
    return send(res, 200, parts[2] === "deny" ? { ...shown, undoUntil: request.undoUntil } : shown);
  }
  if (path === "/device-keys" && !post)
    return send(res, 200, {
      userId: me.id,
      chainRootKeyId: myRoot(),
      links: wholeChain()[0]?.links ?? [],
      items: chainState.keys.map(keyJson),
      sessionKeys: sessionKeys.map((key) => ({ ...key, current: key.id === currentSessionKey })),
      retiredKeyIds: [...retiredKeys].sort(),
    });
  if (path === "/session-keys" && post) {
    const input = await body(req);
    const delegation = input.delegation as { payload: string };
    const doc = JSON.parse(Buffer.from(delegation.payload, "base64url").toString()) as {
      keyId: string;
      label: string;
      issuedAt: string;
      expiresAt: string;
    };
    const existing = sessionKeys.find((key) => key.keyId === doc.keyId);
    const row = existing ?? {
      id: randomUUID(),
      keyId: doc.keyId,
      label: doc.label,
      issuedAt: doc.issuedAt,
      expiresAt: doc.expiresAt,
      lastUsedAt: null,
    };
    Object.assign(row, { issuedAt: doc.issuedAt, expiresAt: doc.expiresAt });
    if (!existing) sessionKeys.push(row);
    currentSessionKey = row.id;
    return send(res, 201, {
      id: row.id,
      keyId: row.keyId,
      label: row.label,
      issuedAt: row.issuedAt,
      expiresAt: row.expiresAt,
    });
  }
  if (parts[0] === "session-keys" && parts[2] === "revoke" && post) {
    const at = sessionKeys.findIndex((key) => key.id === parts[1]);
    if (at < 0) return problem(res, 404, "not_found");
    sessionKeys.splice(at, 1);
    return send(res, 200, {});
  }
  if (path === "/signing-requests" && post) {
    const input = await body(req);
    const machine = machines.find((item) => item.id === input.machineId);
    const request: MockSigningRequest = {
      id: randomUUID(),
      payload: String(input.payload),
      documentKind: String(input.documentKind),
      machineName: machine?.name,
      deviceLabel: sessionKeys.find((key) => key.id === currentSessionKey)?.label ?? "另一個瀏覽器",
      createdAt: iso(),
      expiresAt: iso(5 * 60_000),
      status: "PENDING",
    };
    signingRequests.set(request.id, request);
    return send(res, 201, { id: request.id, expiresAt: request.expiresAt });
  }
  if (path === "/signing-requests" && !post)
    return send(res, 200, {
      items: [...signingRequests.values()]
        .filter((item) => item.status === "PENDING")
        .map(({ payload: _payload, signature: _signature, chains: _chains, ...item }) => item),
    });
  if (parts[0] === "signing-requests" && parts[1] && !parts[2] && !post) {
    const request = signingRequests.get(parts[1]);
    return request ? send(res, 200, request) : problem(res, 404, "not_found");
  }
  if (
    parts[0] === "signing-requests" &&
    parts[1] &&
    (parts[2] === "signature" || parts[2] === "deny") &&
    post
  ) {
    const request = signingRequests.get(parts[1]);
    if (!request) return problem(res, 404, "not_found");
    if (request.status !== "PENDING") return problem(res, 409, "request_decided");
    const input = await body(req);
    Object.assign(
      request,
      parts[2] === "deny"
        ? { status: "DENIED" }
        : { status: "SIGNED", signature: input.signature, chains: input.chains },
    );
    return send(res, 200, { status: request.status });
  }
  if (path === "/device-keys/link-draft" && post) {
    const input = await body(req);
    const keys = chainState.keys;
    const head = keys[keys.length - 1];
    if (!head) return problem(res, 422, "no_signer_chain");
    const prevHash = b64(sha(Buffer.from(head.payload, "base64url")));
    return send(res, 200, {
      ...signable({
        type: "hsulab.device-link/1",
        userId: me.id,
        chainSeq: keys.length,
        prevHash,
        newKey: {
          keyId: keyIdOf(String(input.publicKey)),
          type: "webauthn",
          publicKey: String(input.publicKey),
          label: String(input.label),
        },
        label: String(input.label),
      }),
      chainSeq: keys.length,
      prevHash,
    });
  }
  if (path === "/device-keys" && post) {
    const input = await body(req);
    if (input.chainRoot) {
      if (chainState.keys.length) return problem(res, 409, "chain_exists");
      const payload = String((input.chainRoot as { payload: string }).payload);
      const doc = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
        userId: string;
        credentialId: string;
        publicKey: string;
      };
      if (doc.userId !== me.id) return problem(res, 422, "document_invalid");
      const label =
        portalPasskeys.find((item) => item.credentialId === doc.credentialId)?.nickname ??
        "Passkey";
      const key = appendEntry({
        kind: "PASSKEY",
        label,
        publicKey: doc.publicKey,
        credentialId: doc.credentialId,
        payload,
        hash: b64(sha(Buffer.from(payload, "base64url"))),
      });
      return send(res, 201, keyJson(key));
    }
    if (retiredKeys.has(keyIdOf(String(input.publicKey))))
      return problem(res, 409, "device_key_revoked");
    const byPortal = (input.link as { signatures: { type: string }[] }).signatures[0]?.type === "portal";
    const key = appendLink("PASSKEY", String(input.label), String(input.publicKey), {
      credentialId: String(input.credentialId),
      ...(byPortal && { signedById: null }),
    });
    return send(res, 201, keyJson(key));
  }
  if (path === "/device-link-requests" && !post)
    return send(res, 200, {
      items: await Promise.all(
        [...pendingLinks.values()]
          .filter((item) => item.status === "PENDING" && Date.parse(item.expiresAt) > Date.now())
          .map(async (item) => ({
            code: item.code,
            kind: item.kind ?? "CLI",
            label: item.label,
            keyId: keyIdOf(item.publicKey),
            words: await keyWords(item.publicKey),
            expiresAt: item.expiresAt,
          })),
      ),
    });
  if (path === "/device-keys/pending" && post) {
    const input = await body(req);
    if (input.kind !== "PASSKEY") return problem(res, 422, "device_key_kind");
    if (!chainState.keys.length) return problem(res, 409, "chain_empty");
    const code = `P${Math.random().toString(36).slice(2, 5).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    const created: PendingLink = {
      code,
      kind: "PASSKEY",
      credentialId: String(input.credentialId),
      label: String(input.label),
      publicKey: String(input.publicKey),
      noiseKey: "",
      status: "PENDING",
      expiresAt: iso(10 * 60_000),
      linkedAt: null,
    };
    pendingLinks.set(code, created);
    // The CLI's `hsulab device approve` signs it a few seconds later.
    setTimeout(() => {
      if (created.status !== "PENDING") return;
      appendLink("PASSKEY", created.label, created.publicKey, {
        credentialId: created.credentialId,
      });
      created.status = "LINKED";
      created.linkedAt = iso();
    }, 8_000);
    return send(res, 201, {
      code,
      words: await keyWords(created.publicKey),
      expiresAt: created.expiresAt,
    });
  }
  if (parts[0] === "device-link-requests" && parts[1] && !post) {
    const pending = pendingLinks.get(decodeURIComponent(parts[1]).toUpperCase());
    if (!pending) return problem(res, 404, "not_found");
    const status =
      pending.status === "PENDING" && Date.parse(pending.expiresAt) <= Date.now()
        ? "EXPIRED"
        : pending.status;
    return send(res, 200, {
      code: pending.code,
      kind: pending.kind ?? "CLI",
      label: pending.label,
      words: await keyWords(pending.publicKey),
      publicKey: pending.publicKey,
      status,
      expiresAt: pending.expiresAt,
      ...(pending.linkedAt ? { linkedAt: pending.linkedAt } : {}),
      ...(status === "PENDING" ? { draft: pendingDraft(pending) } : {}),
    });
  }
  if (parts[0] === "device-keys" && parts[1] === "pending" && parts[3] === "link" && post) {
    const pending = pendingLinks.get(decodeURIComponent(parts[2] ?? "").toUpperCase());
    if (!pending) return problem(res, 404, "not_found");
    if (pending.status === "LINKED") return problem(res, 409, "request_used");
    if (pending.status === "EXPIRED" || Date.parse(pending.expiresAt) <= Date.now())
      return problem(res, 410, "request_expired");
    const input = await body(req);
    const link = input.link as { payload: string };
    const draft = pendingDraft(pending);
    if (link.payload !== draft.payload) return problem(res, 422, "draft_mismatch");
    if (draft.emptyChain) {
      const root = input.passkeyRoot as { credentialId: string; publicKey: string } | undefined;
      if (!root) return problem(res, 422, "passkey_root_required");
      const implicit = canonicalize({
        type: "hsulab.chain-root/1",
        userId: me.id,
        credentialId: root.credentialId,
        publicKey: root.publicKey,
      });
      appendEntry({
        kind: "PASSKEY",
        label:
          portalPasskeys.find((item) => item.credentialId === root.credentialId)?.nickname ??
          "Passkey",
        publicKey: root.publicKey,
        credentialId: root.credentialId,
        payload: b64(Buffer.from(implicit)),
        hash: "",
      });
    }
    const key = appendEntry({
      kind: "CLI",
      label: pending.label,
      publicKey: pending.publicKey,
      payload: link.payload,
      hash: b64(sha(Buffer.from(link.payload, "base64url"))),
    });
    pending.status = "LINKED";
    pending.linkedAt = iso();
    return send(res, 201, keyJson(key));
  }
  if (path === "/device-keys/reset" && post) {
    const input = await body(req);
    // A Passkey-signed root is its own recent check; a CLI root needs auth_time.
    if (input.chainRoot) {
      const payload = String((input.chainRoot as { payload: string }).payload);
      const doc = JSON.parse(Buffer.from(payload, "base64url").toString()) as {
        credentialId: string;
        publicKey: string;
      };
      if (retiredKeys.has(keyIdOf(doc.publicKey))) return problem(res, 409, "root_key_revoked");
      for (const key of chainState.keys) {
        if (!key.revokedAt && key.publicKey !== doc.publicKey)
          retiredKeys.add(keyIdOf(key.publicKey));
        key.revokedAt = iso();
      }
      chainState.generation++;
      chainState.keys = [];
      const key = appendEntry({
        kind: "PASSKEY",
        label:
          portalPasskeys.find((item) => item.credentialId === doc.credentialId)?.nickname ??
          "Passkey",
        publicKey: doc.publicKey,
        credentialId: doc.credentialId,
        payload,
        hash: b64(sha(Buffer.from(payload, "base64url"))),
      });
      return send(res, 201, keyJson(key));
    }
    if (Date.now() / 1000 - authTimeOf(req) > 300)
      return problem(res, 403, "recent_verification_required");
    return problem(res, 422, "root_invalid");
  }
  if (parts[0] === "device-keys" && parts[2] === "grants")
    return send(res, 200, {
      items: [
        {
          grantId: machines[0]!.grants[0]!.id,
          machineId: machines[0]!.id,
          machineName: "gpu1",
          granteeName: "王小明",
          permissions: ["VIEW", "SSH"],
          sshAccounts: ["xiaoming"],
          expiresAt: iso(3 * HOUR),
          relation: "signed",
        },
        {
          grantId: randomUUID(),
          machineId: machines[3]!.id,
          machineName: "lab-a100",
          granteeName: "你",
          permissions: ["VIEW", "FORWARD", "SSH"],
          sshAccounts: ["lin"],
          expiresAt: iso(3 * HOUR),
          relation: "bound",
        },
      ],
    });
  if (parts[0] === "device-keys" && parts[2] === "revoke-preview") {
    const key = chainState.keys.find((k) => k.id === parts[1]);
    const approved = chainState.keys.filter((k) => k.signedById === key?.id && !k.revokedAt);
    const also = url.searchParams.get("alsoRemoveApproved") === "true";
    const removed = [...(key ? [key] : []), ...(also ? approved : [])];
    return send(res, 200, {
      keyId: key ? keyIdOf(key.publicKey) : "",
      approvedDevices: approved.map(keyJson),
      grants: [],
      documents: removed.map((k) => ({
        keyId: keyIdOf(k.publicKey),
        document: {
          type: "hsulab.key-revocation/1",
          userId: me.id,
          keyId: keyIdOf(k.publicKey),
          revokedAtChainSeq: chainState.keys.length,
          revokedAtHeadHash: headHash(),
        },
      })),
      chains: wholeChain(),
      connections: machines
        .filter((m) => removed.some((k) => keyIdOf(k.publicKey) === meshPolicies.get(m.id)?.signer))
        .map((m) => ({ machineId: m.id, name: m.name })),
    });
  }
  if (parts[0] === "device-keys" && parts[2] === "revoke" && post) {
    const input = await body(req);
    const key = chainState.keys.find((k) => k.id === parts[1]);
    if (!key) return problem(res, 404, "not_found");
    const revoked = [
      key,
      ...(input.alsoRemoveApproved ? chainState.keys.filter((k) => k.signedById === key.id) : []),
    ];
    for (const item of revoked) {
      item.revokedAt = iso();
      retiredKeys.add(keyIdOf(item.publicKey));
    }
    return send(res, 200, {
      revokedDeviceKeyIds: revoked.map((item) => item.id),
      revokedGrants: input.alsoRevokeGrants ? 1 : 0,
    });
  }
  if (path === "/mesh-groups")
    return send(res, 200, {
      items: [
        {
          groupId: "6d3f1b2a-5c4e-4f7a-8b9c-0d1e2f3a4b5c",
          version: 1,
          name: "GPU 叢集",
          members: machines.filter((m) => m.kind === "LAB").map((m) => m.id),
          headHash: b64(sha("group")),
        },
      ],
    });
  if (path === "/people") {
    const q = (url.searchParams.get("q") ?? "").toLowerCase();
    const hits = Object.values(people).filter(
      (p) => p.id !== me.id && (p.name.includes(q) || p.username.includes(q)),
    );
    return send(res, 200, {
      items: hits.map((p) => ({ ...p, avatar: null, chainRootKeyId: rootOf(p.id) })),
      ...(url.searchParams.get("include") === "roles"
        ? { roles: memberRole.name.includes(q) ? [memberRole] : [] }
        : {}),
    });
  }
  if (parts[0] === "enrollments" && parts[1] === "by-code" && parts[2]) {
    const code = decodeURIComponent(parts[2]).replace(/-/g, "").toUpperCase();
    if (code !== enrollment.userCode || enrollment.approved) return problem(res, 404, "not_found");
    enrollment.endsAt ??= Date.now() + CODE_MS;
    if (enrollment.endsAt <= Date.now()) return problem(res, 404, "not_found");
    const kind = (url.searchParams.get("kind") ?? enrollment.kind) as "PERSONAL" | "LAB";
    // As Connect: a personal genesis pins the approver's chain root, so without one it is 422.
    if (kind === "PERSONAL" && !chainState.keys.length) return problem(res, 422, "no_signer_chain");
    // MOCK_PREVIEW_FAIL=1: a real read failure, for the 「暫時無法讀取這台機器」 state.
    if (process.env.MOCK_PREVIEW_FAIL === "1") return problem(res, 500, "internal");
    const signers = signersFor(kind);
    const lines = signers.map((signer) => `${signer.userId} ${signer.chainRootKeyId}`).sort();
    const genesis = {
      type: "hsulab.machine-policy/1",
      machineId: enrollment.id,
      machineKeyId: keyIdOf(enrollment.machineKey),
      noiseKeyId: keyIdOf(enrollment.noiseKey),
      ownerUserId: me.id,
      version: 1,
      prevHash: "",
      kind,
      signers: signers.map(({ userId, chainRootKeyId }) => ({ userId, chainRootKeyId })),
      adminsAllowed: { tunnel: false, sshAccounts: [] },
      ssh: {
        enabled: false,
        portalCert: false,
        accountMap: [],
        sharedServer: { enabled: false, groups: [] },
      },
      services: [],
      ownerAnyPort: false,
      grants: [],
      issuedAt: policyTime(new Date()),
    };
    // The MACHINE link sits at the approver's chain head (T-B5).
    const machineLink = {
      type: "hsulab.device-link/1",
      kind: "MACHINE",
      userId: me.id,
      chainSeq: chainState.keys.length,
      prevHash: headHash(),
      newKey: {
        keyId: keyIdOf(enrollment.machineKey),
        type: "ed25519",
        publicKey: enrollment.machineKey,
        label: enrollment.name,
      },
      noiseKey: enrollment.noiseKey,
      label: enrollment.name,
    };
    return send(res, 200, {
      machineId: enrollment.id,
      name: enrollment.name,
      kind,
      joinTokenFixesKind: false,
      signers,
      signerChainFingerprint: `sha256:${sha(lines.join("\n")).toString("hex")}`,
      signerChainWords: (await signerChainWords(signers)).join(" "),
      approvalDraft: signable({
        type: "hsulab.enrollment-approval/1",
        genesis,
        machineLink,
      } as unknown as JsonObject),
      // GAP: Connect does not say the end yet; MOCK_CODE_END=unsaid answers as it does.
      ...(process.env.MOCK_CODE_END !== "unsaid" && {
        expiresAt: new Date(enrollment.endsAt).toISOString(),
      }),
      requester: { hostname: "gpu3.lab", os: "Ubuntu 24.04", ip: "10.70.20.9" },
    });
  }
  if (parts[0] === "enrollments" && parts[2] === "approve" && post) {
    const input = await body(req);
    const approval = input.approval as { payload: string; signatures: unknown[] } | undefined;
    if (!approval || approval.signatures?.length !== 1)
      return problem(res, 422, "enrollment_approval_invalid");
    if (enrollment.endsAt && enrollment.endsAt <= Date.now())
      return problem(res, 409, "enrollment_expired");
    const bundle = JSON.parse(Buffer.from(approval.payload, "base64url").toString()) as {
      genesis: { kind: "PERSONAL" | "LAB" };
      machineLink: JsonObject & { chainSeq: number; prevHash: string };
    };
    const doc = bundle.genesis;
    if (bundle.machineLink.chainSeq !== chainState.keys.length)
      return problem(res, 422, "device_chain_seq_mismatch");
    if (bundle.machineLink.prevHash !== headHash())
      return problem(res, 422, "device_prev_hash_mismatch");
    // Connect stores the bundle as the MACHINE row's link; its head is the embedded link's hash.
    appendEntry({
      kind: "MACHINE",
      label: enrollment.name,
      publicKey: enrollment.machineKey,
      payload: approval.payload,
      hash: b64(sha(Buffer.from(canonicalize(bundle.machineLink)))),
    });
    enrollment.approved = true;
    const created = machine({
      id: enrollment.id,
      name: enrollment.name,
      kind: doc.kind,
      policyVersion: 1,
      signers: signersFor(doc.kind).map(({ userId, name }) => ({ userId, name })),
      inventory: { cpu: { model: "AMD Ryzen 9 7950X", cores: 16 }, memoryBytes: 64 * GB },
    });
    // Approved is not joined: hsulabd connects only once its terminal accepted the signer's words.
    Object.assign(created, {
      online: false,
      transport: null,
      lastOnlineAt: null,
      appliedPolicyVersion: null,
    });
    machines.push(created);
    const joinMs = Number(process.env.MOCK_JOIN_MS ?? 8000);
    if (joinMs > 0)
      setTimeout(() => {
        Object.assign(created, {
          online: true,
          transport: "quic",
          lastOnlineAt: iso(),
          appliedPolicyVersion: created.policyVersion,
        });
        machineChanged(created.id, ["state"]);
      }, joinMs);
    const signers = signersFor(doc.kind);
    return send(res, 201, {
      ...detailJson(created),
      machineId: created.id,
      machineWords: (await keyWords(enrollment.machineKey)).join(" "),
      signers,
      signerChainFingerprint: "sha256:00",
      signerChainWords: (await signerChainWords(signers)).join(" "),
    });
  }
  return problem(res, 404, "not_found");
}).listen(CONNECT_PORT, "127.0.0.1", () => console.log(`mock Connect on :${CONNECT_PORT}`));
