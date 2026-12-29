import { afterEach, expect, test } from "bun:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { TooltipProvider } from "@ncku-hsulab/ui/tooltip";
import { routeTrail } from "../src/app/route-table";
import { ReauthProvider } from "../src/features/account/reauth/reauth-context";
import { NasPage, parseView, viewPath } from "../src/features/nas/nas-page";
import { smbSetup } from "../src/features/nas/connect";
import type { NasAccount, NasFolder } from "../src/features/nas/client";

const saved = ["window", "navigator"].map(
  (name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const,
);
afterEach(() => {
  for (const [name, descriptor] of saved)
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
});

const id = "11111111-1111-4111-8111-111111111111";
const base: NasAccount = {
  userId: id,
  username: "hsu_member_1a2b3c4d",
  tier: "MEMBER",
  status: "ACTIVE",
  version: 1,
  passwordSetAt: null,
  errorCode: null,
};
const agents = {
  mac: { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) Safari/605", maxTouchPoints: 0 },
  windows: { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", maxTouchPoints: 0 },
  linux: { userAgent: "Mozilla/5.0 (X11; Linux x86_64)", maxTouchPoints: 0 },
  iphone: { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1)", maxTouchPoints: 5 },
  android: { userAgent: "Mozilla/5.0 (Linux; Android 15) Mobile", maxTouchPoints: 5 },
};
const folders: NasFolder[] = [
  { name: "home", description: "", access: "READ_WRITE" },
  { name: "資料 集", description: "資料集與影片", access: "READ_ONLY" },
  { name: "assets", description: "Published", access: "READ_WRITE" },
  { name: "bad/name", description: "Unsafe", access: "READ_WRITE" },
];

function render({
  pathname = "/nas",
  account = base,
  list = folders,
  agent = "mac",
  connect = null,
}: {
  pathname?: string;
  account?: NasAccount | null;
  list?: NasFolder[] | null;
  agent?: keyof typeof agents;
  /** The person's computers on Connect and which of them reach the NAS; null: not on Connect. */
  connect?: { computers: string[]; reach: string[]; address?: string | null; port?: number } | null;
} = {}) {
  Object.defineProperty(globalThis, "window", {
    value: Object.assign(new EventTarget(), { location: { pathname, search: "" } }),
    configurable: true,
  });
  Object.defineProperty(globalThis, "navigator", { value: agents[agent], configurable: true });
  const client = new QueryClient();
  client.setQueryData(["nas", "me"], {
    configured: true,
    dsmUrl: "https://nas.example.test",
    smbPath: "\\\\nas.example.test\\home",
    connectMachineId: connect ? nasMachine : null,
    account,
  });
  if (connect) {
    const machine = (name: string) => ({ id: name, name, kind: "PERSONAL", mine: true });
    client.setQueryData(["connect", "machines", "mine"], {
      items: connect.computers.map(machine),
    });
    client.setQueryData(["connect", "mesh-network"], {
      nodes: [
        {
          id: nasMachine,
          name: "nas",
          kind: "LAB",
          online: true,
          address: connect.address === undefined ? "10.77.0.9" : connect.address,
        },
      ],
      selectors: [
        { id: "role", type: "role", label: "成員", members: connect.reach, mine: true },
        { id: "other", type: "role", label: "管理員", members: [] },
      ],
      grants: [
        {
          to: nasMachine,
          selector: "role",
          ports: [{ proto: "TCP", from: connect.port ?? 445, to: connect.port ?? 445 }],
          ssh: false,
        },
      ],
    });
  }
  if (list) client.setQueryData(["nas", "me", "folders"], list);
  try {
    return renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <TooltipProvider>
          <ReauthProvider userId={id}>
            <NasPage />
          </ReauthProvider>
        </TooltipProvider>
      </QueryClientProvider>,
    );
  } finally {
    client.clear();
  }
}
const nasMachine = "22222222-2222-4222-8222-222222222222";
const joined = { computers: ["mac"], reach: ["mac"] };
const dataset = viewPath({ name: "folder", share: "資料 集" });

test("each folder has its own URL, whatever its name", () => {
  for (const share of ["home", "資料 集", "a%2Fb", "password"]) {
    const view = { name: "folder", share } as const;
    expect(parseView(viewPath(view))).toEqual(view);
  }
  expect(parseView("/nas/folders/%E0%A4%A")).toEqual({ name: "overview" });
  expect(parseView("/nas/folders")).toEqual({ name: "overview" });
  expect(routeTrail(dataset, "workspace").map((crumb) => crumb.label)).toEqual([
    "我的工作區",
    "NAS",
    "資料 集",
  ]);
  const odd = viewPath({ name: "folder", share: "100%25" });
  expect(routeTrail(odd, "workspace").at(-1)).toEqual({ label: "100%25", href: odd });
});

test("the page lists home and the folders one can open; only read-only ones say so", () => {
  const html = render();
  expect(html).toContain('href="/nas/folders/home"');
  expect(html).toContain(`href="${dataset}"`);
  expect(html).toContain("資料集與影片");
  const row = (href: string) => html.split("<li").find((item) => item.includes(`href="${href}"`))!;
  expect(row(dataset)).toContain("唯讀");
  expect(html.replace(row(dataset), "")).not.toContain("唯讀");
  // A name with no safe address is not offered.
  expect(html).not.toContain("bad/name");
  expect(html).toContain('data-tour="nas-account"');
  expect(html).toContain('data-tour="nas-password"');
  expect(html).toContain("尚未設定");
});

test("DSM's own folders are folded behind one row, never in the way", () => {
  const html = render({
    list: [
      ...folders,
      { name: "web_packages", description: "", access: "READ_WRITE" },
      { name: "NetBackup", description: "System default shared folder", access: "READ_WRITE" },
    ],
  });
  expect(html).toContain("顯示系統資料夾（2 個）");
  expect(html).not.toContain("web_packages");
  expect(html).not.toContain("NetBackup");
  expect(html).toContain('href="/nas/folders/assets"');
  expect(render()).not.toContain("系統資料夾");
});

test("the account and its password come before the folders", () => {
  const html = render({ account: { ...base, passwordSetAt: "2026-12-17T00:00:00Z" } });
  expect(html.indexOf("更換密碼")).toBeGreaterThan(0);
  expect(html.indexOf("更換密碼")).toBeLessThan(html.indexOf('href="/nas/folders/home"'));
  expect(html).not.toContain("SMB 密碼");
});

test("home shows while the rest loads, and alone when it is all there is", () => {
  expect(render({ list: null })).toContain('href="/nas/folders/home"');
  expect(render({ list: folders.slice(0, 1) })).toContain("沒有其他能開啟的資料夾。");
});

test("no account, and one that is not active, list no folders", () => {
  expect(render({ account: null })).toContain("還沒有 NAS 帳號");
  // A page below that cannot open keeps its own name in the header.
  expect(render({ account: null, pathname: dataset })).toMatch(/<h1[^>]*>(<[^>]+>)*資料 集/);
  const disabled = { ...base, status: "DISABLED" } as const;
  expect(render({ account: disabled })).not.toContain("/nas/folders/");
  const deep = render({ account: disabled, pathname: dataset });
  expect(deep).toContain("帳號已停用，暫時不能開啟資料夾");
  expect(deep).not.toContain("smb://");
});

test("the guide starts on the visitor's system with the address it takes", () => {
  const smb = "smb://nas.example.test/%E8%B3%87%E6%96%99%20%E9%9B%86";
  const mac = render({ pathname: dataset });
  expect(mac).toContain(`href="${smb}"`);
  expect(mac).not.toContain(`href="${smb}" target`);
  expect(mac).toContain("唯讀 · 資料集與影片");
  expect(mac).toContain("hsu_member_1a2b3c4d");
  expect(mac).toContain('href="/nas/password"');
  expect(mac).toContain("/t/warp-setup");

  const windows = render({ pathname: dataset, agent: "windows" });
  expect(windows).toContain("檔案總管的網址列");
  expect(windows).toContain("nas.example.test\\資料 集");
  expect(windows).not.toContain("smb://");

  const linux = render({ pathname: dataset, agent: "linux" });
  expect(linux).toContain("Ctrl+L");
  expect(linux).not.toContain('href="smb:');
  for (const html of [mac, windows, linux]) expect(html).not.toContain("hsulab.internal");
});

test("a phone gets the addresses and no desktop steps", () => {
  for (const agent of ["iphone", "android"] as const) {
    const html = render({ pathname: dataset, agent });
    expect(html).toContain("用電腦開啟這一頁");
    expect(html).toContain("smb://nas.example.test/");
    expect(html).not.toContain('href="smb:');
    expect(html).not.toContain("1. 開啟");
    expect(html.includes("「檔案」App")).toBe(agent === "iphone");
  }
});

test("home's guide needs no answer from the NAS; a folder one cannot open shows no address", () => {
  const home = render({ pathname: "/nas/folders/home", list: null });
  expect(home).toContain('href="smb://nas.example.test/home"');
  const other = render({ pathname: "/nas/folders/secret" });
  expect(other).toContain("你不能開啟這個資料夾");
  expect(other).not.toContain("smb://");
  expect(render({ pathname: "/nas/folders/bad%2Fname" })).not.toContain("smb://");
});

test("Connect comes first where it works, the lab network second", () => {
  const share = "%E8%B3%87%E6%96%99%20%E9%9B%86";
  for (const agent of ["mac", "linux"] as const) {
    const html = render({ pathname: dataset, agent, connect: joined });
    // The name has a space: quoted for the shell.
    expect(html).toContain("hsulab connect smb setup nas &#x27;資料 集&#x27;");
    expect(html).toContain(`smb://nas.hsulab.internal/${share}`);
    expect(html).not.toContain("nas.example.test");
    expect(html).toContain("實驗室網路或 VPN");
    expect(html).toContain("改用 Mesh IP");
    expect(html).not.toContain("先連上實驗室網路或 VPN");
    expect(html).not.toContain("加入這台電腦");
  }
  expect(render({ pathname: dataset, connect: joined })).toContain(
    `href="smb://nas.hsulab.internal/${share}"`,
  );
});

test("only what is missing is asked for", () => {
  const none = render({ pathname: dataset, connect: { computers: [], reach: [] } });
  expect(none).toContain('href="/connect/add"');
  const waiting = render({ pathname: dataset, connect: { computers: ["mac"], reach: [] } });
  expect(waiting).toContain('href="/connect/m/mac"');
  expect(waiting).not.toContain("加入這台電腦");
});

test("Windows uses the NAS hostname, with the same choices and PowerShell setup", () => {
  const html = render({ pathname: dataset, agent: "windows", connect: joined });
  expect(html).toContain("HsuLab Connect");
  expect(html).toContain("實驗室網路或 VPN");
  expect(html).toContain("\\\\nas.hsulab.internal\\資料 集");
  expect(html).not.toContain("nas.example.test");
  expect(html).toContain("改用 Mesh IP");
  expect(html).not.toContain("10.77.0.9");
  expect(html).toContain("PowerShell");
  expect(html).toContain("hsulab connect smb setup nas &#x27;資料 集&#x27;");
});

test("no Windows address is guessed, and a non-SMB grant gives no Connect option", () => {
  for (const address of [null, "not-an-ip", "10.77.0.1/path"]) {
    const html = render({ pathname: dataset, agent: "windows", connect: { ...joined, address } });
    expect(html).toContain("nas.hsulab.internal");
    expect(html).not.toContain("改用 Mesh IP");
    expect(html).not.toContain("nas.example.test");
    expect(html).not.toContain("10.77.0.1/path");
  }
  for (const agent of ["mac", "linux", "windows"] as const) {
    const html = render({ pathname: dataset, agent, connect: { ...joined, port: 22 } });
    expect(html).not.toContain("hsulab.internal");
    expect(html).not.toContain("10.77.0.9");
    expect(html).not.toContain("smb setup");
    expect(html).toContain("nas.example.test");
  }
});

test("a phone starts on the lab network and can select Connect for a computer", () => {
  const html = render({ pathname: dataset, agent: "iphone", connect: joined });
  expect(html).toContain("HsuLab Connect");
  expect(html).not.toContain("smb://nas.hsulab.internal/");
  expect(html).toContain("smb://nas.example.test/");
  expect(html).not.toContain("smb setup");
});

test("NAS itself offers the command on all three desktop platforms", () => {
  for (const agent of ["mac", "linux", "windows"] as const)
    expect(render({ agent, connect: joined })).toContain("hsulab connect smb setup nas<");
  expect(render({ agent: "iphone", connect: joined })).not.toContain("smb setup");
  expect(render()).not.toContain("smb setup");
});

test("the command survives any folder name", () => {
  expect(smbSetup("nas", "archive")).toBe("hsulab connect smb setup nas archive");
  expect(smbSetup("nas", "it's $HOME")).toBe("hsulab connect smb setup nas 'it'\\''s $HOME'");
  expect(smbSetup("nas", "it's $HOME", "windows")).toBe(
    "hsulab connect smb setup nas 'it''s $HOME'",
  );
  expect(smbSetup("nas", "it’s mine", "windows")).toBe("hsulab connect smb setup nas");
  expect(smbSetup("nas", "-x")).toBe("hsulab connect smb setup nas");
});
