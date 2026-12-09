import { canonicalize, isObject, type Json, type JsonObject } from "@/lib/connect-jcs";
import type { Grantee, Permission } from "./document";

/**
 * The review of a signature, worded from the exact document about to be signed (compared with
 * the draft it started from), never from form state. A pure function: the same bytes always
 * read the same. Every policy field has a wording; an unknown one reads 「其他變更：<field>」.
 */

export type Phrase = { text: string; strong?: boolean };
export type ReviewRow = { label: string; value: string; tone?: "warn" };
export type Review = {
  /** The main change as one sentence; risky words are `strong`. */
  sentence: Phrase[];
  /** One short line under it, when the sentence alone does not say what follows. */
  note?: string;
  rows: ReviewRow[];
  /** Further changes in the same version, one line each. */
  also: string[];
  /** High-risk consequences, each a full sentence (proposal §3.4). */
  risks: string[];
  from: number;
  to: number;
};

export type Names = {
  machine: string;
  person: (grantee: Grantee) => string;
  /** A device key's label, when the directory knows it. */
  device?: (keyId: string) => string | undefined;
};

type Item = { sentence: Phrase[]; rows?: ReviewRow[]; risks?: string[] };

const permissionWords: Record<Permission, string> = {
  VIEW: "查看",
  FORWARD: "使用服務",
  SSH: "SSH",
};

const weekday = ["週日", "週一", "週二", "週三", "週四", "週五", "週六"];

/** 「12 月 1 日（週一）18:00」 in the viewer's time zone. */
export function absoluteTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const time = new Intl.DateTimeFormat("zh-TW", {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
  return `${date.getMonth() + 1} 月 ${date.getDate()} 日（${weekday[date.getDay()]}）${time}`;
}

/** 「4 小時」, 「7 天」, 「90 分鐘」. */
export function spanText(seconds: number): string {
  if (seconds < 3600) return `${Math.max(1, Math.round(seconds / 60))} 分鐘`;
  if (seconds < 86_400 || seconds % 86_400 !== 0) {
    const hours = Math.round(seconds / 3600);
    return hours >= 48 ? `${Math.round(seconds / 86_400)} 天` : `${hours} 小時`;
  }
  return `${seconds / 86_400} 天`;
}

const str = (value: Json | undefined) => (typeof value === "string" ? value : "");
const strs = (value: Json | undefined) =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
const grantee = (value: Json | undefined): Grantee =>
  isObject(value) && (value.type === "user" || value.type === "role")
    ? { type: value.type, id: str(value.id) }
    : { type: "user", id: "" };
const byKey = (list: Json | undefined, key: string) =>
  new Map(
    (Array.isArray(list) ? list : [])
      .filter(isObject)
      .map((item) => [str(item[key]), item] as const),
  );
const same = (a: Json | undefined, b: Json | undefined) =>
  canonicalize(a ?? null) === canonicalize(b ?? null);
const list = (words: string[]) => words.join("、");

/**
 * Administrator access (PROTOCOL.md 12.28): who (every current Portal administrator), the accounts, root, services,
 * and that it has no expiry. Widening reads as one sentence with its rows; closing says what ends.
 */
function adminItem(base: JsonObject, next: JsonObject, machine: string): Item {
  const read = (doc: JsonObject) => {
    const admins = isObject(doc.adminsAllowed) ? doc.adminsAllowed : {};
    const all = strs(admins.sshAccounts);
    return {
      accounts: all.filter((account) => account !== "root"),
      root: all.includes("root"),
      forward: admins.tunnel === true,
    };
  };
  const [was, now] = [read(base), read(next)];
  const widens =
    now.accounts.some((account) => !was.accounts.includes(account)) ||
    (now.root && !was.root) ||
    (now.forward && !was.forward);
  if (!widens) {
    const ends: string[] = [];
    if (was.root && !now.root) ends.push("以 root 登入");
    const gone = was.accounts.filter((account) => !now.accounts.includes(account));
    if (gone.length) ends.push(`以 ${list(gone)} 登入`);
    if (was.forward && !now.forward) ends.push("連到已發布的服務");
    return {
      sentence: [{ text: `${machine}：Portal 管理員不能再${ends.length ? list(ends) : "存取"}。` }],
      rows: [{ label: "生效", value: "設備套用後，相關連線立即中斷" }],
    };
  }
  const does: string[] = [];
  // Root is already its own clause; SSH names only the other accounts then.
  if (now.accounts.length) does.push(`用 SSH 登入 ${list(now.accounts)}`);
  if (now.forward) does.push("連到已發布的服務");
  const sentence: Phrase[] = now.root
    ? [
        { text: "所有現任 Portal 管理員可用 " },
        { text: "root", strong: true },
        { text: ` 操作整台設備（${machine}）` },
        ...(does.length ? [{ text: `，並可${does.join("、")}` }] : []),
        { text: "，" },
        { text: "不限期", strong: true },
        { text: "。" },
      ]
    : [
        { text: `讓所有現任 Portal 管理員在 ${machine} 上${does.join("並")}，` },
        { text: "不限期", strong: true },
        { text: "。" },
      ];
  const rows: ReviewRow[] = [
    { label: "設備", value: machine },
    { label: "對象", value: "所有現任 Portal 管理員" },
    { label: "本機帳號", value: now.accounts.length ? list(now.accounts) : "無" },
    { label: "root", value: now.root ? "是" : "否", tone: now.root ? "warn" : undefined },
    { label: "已發布服務", value: now.forward ? "可以連" : "不能連" },
    { label: "有效期限", value: "不限期，直到關閉", tone: "warn" },
  ];
  const risks = ["不限期：之後成為管理員的人也包括在內，直到你關閉。"];
  if (now.root) risks.push(`root：管理員可以完全控制 ${machine}，包括讀取所有人的檔案。`);
  return { sentence, rows, risks };
}

function grantItem(grant: JsonObject, issuedAt: string, names: Names): Item {
  const who = names.person(grantee(grant.grantee));
  const permissions = strs(grant.permissions) as Permission[];
  const accounts = strs(grant.sshAccounts);
  const expiresAt = str(grant.expiresAt);
  const device = str(grant.deviceKey);
  const does: string[] = [];
  if (permissions.includes("SSH"))
    does.push(accounts.length ? `用 SSH 登入 ${list(accounts)} 帳號` : "用 SSH 連線");
  if (permissions.includes("FORWARD")) does.push("使用公開的服務");
  if (!does.length) does.push("查看");
  const sentence: Phrase[] = [{ text: `讓 ${who} 在 ${names.machine} 上${does.join("並")}` }];
  if (expiresAt) sentence.push({ text: `，到 ${absoluteTime(expiresAt)} 為止。` });
  else sentence.push({ text: "，" }, { text: "永久", strong: true }, { text: "有效。" });
  const rows: ReviewRow[] = [
    { label: "對象", value: who },
    { label: "權限", value: list(permissions.map((value) => permissionWords[value] ?? value)) },
  ];
  if (accounts.length)
    rows.push({
      label: "本機帳號",
      value: list(accounts),
      tone: accounts.includes("root") ? "warn" : undefined,
    });
  if (expiresAt) {
    const seconds = (Date.parse(expiresAt) - Date.parse(issuedAt)) / 1000;
    rows.push({
      label: "有效期間",
      value: `${spanText(seconds)}，到 ${absoluteTime(expiresAt)} 自動結束`,
    });
  } else rows.push({ label: "有效期間", value: "永久，直到撤銷", tone: "warn" });
  if (device)
    rows.push({ label: "限定裝置", value: names.device?.(device) ?? `${device.slice(7, 19)}…` });
  const risks: string[] = [];
  if (!expiresAt) risks.push("永久有效：不會自動結束，需要你手動撤銷。");
  if (accounts.includes("root"))
    risks.push(`root：對方可以完全控制 ${names.machine}，包括讀取所有人的檔案。`);
  if (accounts.includes("root")) sentence.splice(0, 1, ...rootPhrases(sentence[0]!.text));
  return { sentence, rows, risks };
}

/** Bolds 「root」 inside the first phrase. */
function rootPhrases(text: string): Phrase[] {
  const at = text.indexOf("root");
  if (at < 0) return [{ text }];
  return [
    { text: text.slice(0, at) },
    { text: "root", strong: true },
    { text: text.slice(at + 4) },
  ];
}

function serviceText(service: JsonObject) {
  return `${str(service.name)}（${str(service.protocol)} ${String(service.port ?? "")}）`;
}

const handled = new Set([
  "type",
  "machineId",
  "version",
  "prevHash",
  "issuedAt",
  "grants",
  "services",
  "ssh",
  "adminsAllowed",
  "signers",
  "ownerAnyPort",
  "kind",
]);

export function describeChange(base: JsonObject, next: JsonObject, names: Names): Review {
  const items: Item[] = [];
  const machine = names.machine;
  const issuedAt = str(next.issuedAt);

  const before = byKey(base.grants, "id");
  const after = byKey(next.grants, "id");
  for (const [id, grant] of after)
    if (!before.has(id)) items.push(grantItem(grant, issuedAt, names));
  for (const [id, grant] of before)
    if (!after.has(id))
      items.push({
        sentence: [{ text: `結束 ${names.person(grantee(grant.grantee))} 在 ${machine} 的存取。` }],
      });
  for (const [id, grant] of after) {
    const old = before.get(id);
    // Only the accounts moved: the account map item below says it per person.
    if (
      old &&
      !same(old, grant) &&
      !same({ ...old, sshAccounts: [] }, { ...grant, sshAccounts: [] })
    )
      items.push({ sentence: [{ text: `變更 ${names.person(grantee(grant.grantee))} 的存取。` }] });
  }

  const oldServices = byKey(base.services, "name");
  const newServices = byKey(next.services, "name");
  for (const [name, service] of newServices) {
    const old = oldServices.get(name);
    if (!old)
      items.push({
        sentence: [
          {
            text: `在 ${machine} 公開服務 ${serviceText(service)}${service.publicRoute === true ? "，並允許自架服務指向它" : ""}。`,
          },
        ],
        rows: [
          { label: "服務", value: str(service.name) },
          {
            label: "協定與連接埠",
            value: `${str(service.protocol)} ${String(service.port ?? "")}`,
          },
          { label: "自架服務", value: service.publicRoute === true ? "允許" : "不允許" },
        ],
      });
    else if (old.publicRoute !== service.publicRoute)
      items.push({
        sentence: [
          {
            text:
              service.publicRoute === true
                ? `允許自架服務指向 ${machine} 的 ${name} 服務。`
                : `不再允許自架服務指向 ${machine} 的 ${name} 服務；已接上的路由會停止。`,
          },
        ],
      });
    else if (!same(old, service))
      items.push({
        sentence: [{ text: `變更 ${machine} 的 ${name} 服務為 ${serviceText(service)}。` }],
      });
  }
  for (const [name] of oldServices)
    if (!newServices.has(name))
      items.push({ sentence: [{ text: `移除 ${machine} 的 ${name} 服務。` }] });

  const oldSsh = isObject(base.ssh) ? base.ssh : {};
  const newSsh = isObject(next.ssh) ? next.ssh : {};
  if (oldSsh.enabled !== newSsh.enabled)
    items.push({
      sentence: [{ text: `${newSsh.enabled === true ? "開啟" : "關閉"} ${machine} 的 SSH 服務。` }],
    });
  if (oldSsh.portalCert !== newSsh.portalCert)
    items.push({
      sentence: [
        {
          text:
            newSsh.portalCert === true
              ? `允許用 HsuLab 帳號登入 ${machine} 的 SSH（1 小時憑證，自動更新）。`
              : `停止用 HsuLab 帳號登入 ${machine}。`,
        },
      ],
    });
  if (!same(oldSsh.sharedServer, newSsh.sharedServer)) {
    const shared = isObject(newSsh.sharedServer) ? newSsh.sharedServer : {};
    const groups = strs(shared.groups);
    items.push(
      shared.enabled === true
        ? {
            sentence: [
              { text: "讓連線的人可以在 " },
              { text: machine },
              { text: " 自動建立帳號：沒有帳號的人確認後才建立" },
              { text: groups.length ? `（群組 ${list(groups)}）。` : "。" },
            ],
            risks: [`自動建立帳號：沒有帳號的人在 ${machine} 確認後，hsulabd 會建立他的帳號。`],
          }
        : { sentence: [{ text: `關閉 ${machine} 的自動建立帳號。沒有帳號的人將無法登入。` }] },
    );
  }
  if (!same(oldSsh.accountMap, newSsh.accountMap)) {
    // Per person (a person may have one entry per chain): only the people whose accounts moved.
    const accountsBy = (map: Json | undefined) => {
      const out = new Map<string, { who: Grantee; accounts: string[] }>();
      for (const entry of Array.isArray(map) ? map.filter(isObject) : []) {
        const who = grantee(entry.grantee);
        const key = `${who.type}:${who.id}`;
        const accounts = [...new Set([...(out.get(key)?.accounts ?? []), ...strs(entry.accounts)])];
        out.set(key, { who, accounts });
      }
      return out;
    };
    const newGrantAccounts = new Map<string, string[]>();
    for (const [id, grant] of after)
      if (!before.has(id)) {
        const who = grantee(grant.grantee);
        newGrantAccounts.set(`${who.type}:${who.id}`, strs(grant.sshAccounts));
      }
    const was = accountsBy(oldSsh.accountMap);
    const now = accountsBy(newSsh.accountMap);
    const rows: ReviewRow[] = [];
    for (const key of new Set([...was.keys(), ...now.keys()])) {
      const before = was.get(key)?.accounts ?? [];
      const after = now.get(key)?.accounts ?? [];
      if (same(before, after)) continue;
      // A new grant's own accounts: its item already names them.
      const granted = newGrantAccounts.get(key);
      if (
        granted &&
        after.every((account) => before.includes(account) || granted.includes(account))
      )
        continue;
      rows.push({
        label: names.person((now.get(key) ?? was.get(key))!.who),
        value: after.length ? list(after) : "不能用 HsuLab 帳號登入",
        tone: after.includes("root") ? "warn" : undefined,
      });
    }
    if (rows.length)
      items.push({
        sentence: [{ text: `設定用 HsuLab 帳號登入 ${machine} 時的本機帳號。` }],
        rows,
        risks: rows.some((row) => row.tone)
          ? [`root：用 root 登入的人可以完全控制 ${machine}。`]
          : [],
      });
  }
  for (const key of Object.keys(newSsh))
    if (
      !["enabled", "portalCert", "sharedServer", "accountMap"].includes(key) &&
      !same(oldSsh[key], newSsh[key])
    )
      items.push({ sentence: [{ text: `其他變更：ssh.${key}` }] });

  if (!same(base.adminsAllowed, next.adminsAllowed)) items.push(adminItem(base, next, machine));
  if (!same(base.signers, next.signers)) {
    const added = (Array.isArray(next.signers) ? next.signers : []).filter(
      (signer) =>
        !(Array.isArray(base.signers) ? base.signers : []).some((old) => same(old, signer)),
    );
    items.push({
      sentence: [{ text: `變更 ${machine} 的簽署者。` }],
      risks: added.length ? [`新增簽署者：新的簽署者之後可以自己把 ${machine} 開放給任何人。`] : [],
    });
  }
  if (base.ownerAnyPort !== next.ownerAnyPort)
    items.push({
      sentence: [
        {
          text:
            next.ownerAnyPort === true
              ? `允許擁有者連到 ${machine} 的任何連接埠。`
              : `擁有者只能連到 ${machine} 公開的服務。`,
        },
      ],
    });
  if (base.kind !== next.kind) items.push({ sentence: [{ text: `變更 ${machine} 的類型。` }] });
  for (const key of new Set([...Object.keys(base), ...Object.keys(next)]))
    if (!handled.has(key) && !same(base[key], next[key]))
      items.push({ sentence: [{ text: `其他變更：${key}` }] });

  const [main, ...rest] = items;
  return {
    sentence: main?.sentence ?? [{ text: `${machine} 的設定沒有變更。` }],
    rows: main?.rows ?? [],
    also: rest.map((item) => item.sentence.map((phrase) => phrase.text).join("")),
    risks: items.flatMap((item) => item.risks ?? []),
    from: typeof base.version === "number" ? base.version - 1 : 0,
    to: typeof next.version === "number" ? next.version : 0,
  };
}
