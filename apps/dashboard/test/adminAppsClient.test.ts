import { afterEach, expect, test } from "bun:test";
import {
  createApplication,
  enableApplication,
  getAppOwnerCandidates,
  updateApplication,
  type CreateApplicationInput,
} from "../src/api/client";
import { ownerErrorMessage } from "../src/features/catalog/app-owner";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

const input = {
  slug: "lab-docs",
  name: "Lab Docs",
  description: "Research notes",
  category: "文件",
  type: "OIDC",
  url: "https://docs.example.org",
  oidcClientId: "docs-client",
  roles: ["member"],
  directoryRoles: ["admin"],
} satisfies CreateApplicationInput;

test("creates a draft using the generated OpenAPI request body and exact route", async () => {
  let seenPath = "";
  let seenOptions: RequestInit | undefined;
  globalThis.fetch = async (path, options) => {
    seenPath = String(path);
    seenOptions = options;
    return Response.json(
      {
        id: "app-1",
        slug: input.slug,
        name: input.name,
        description: input.description,
        category: input.category,
        type: input.type,
        url: input.url,
      },
      { status: 201 },
    );
  };

  const created = await createApplication(input);
  expect(seenPath).toBe("/api/v1/admin/apps");
  expect(seenOptions?.method).toBe("POST");
  expect(seenOptions?.credentials).toBe("same-origin");
  expect(JSON.parse(String(seenOptions?.body))).toEqual(input);
  expect(created.id).toBe("app-1");
});

test("enables an app only after the server confirms success", async () => {
  let seenPath = "";
  globalThis.fetch = async (path, options) => {
    seenPath = String(path);
    expect(options?.method).toBe("POST");
    return Response.json({ ok: true });
  };

  await enableApplication("app-1");
  expect(seenPath).toBe("/api/v1/admin/apps/app-1/enable");
});

test("reports server configuration and permission failures without claiming enablement", async () => {
  globalThis.fetch = async () =>
    Response.json({ error: "oidc_client_not_configured" }, { status: 400 });
  await expect(enableApplication("app-1")).rejects.toMatchObject({
    status: 400,
    code: "oidc_client_not_configured",
    message: "伺服器尚未配置對應的 OIDC client，無法啟用。",
  });

  globalThis.fetch = async () => Response.json({ error: "forbidden" }, { status: 403 });
  await expect(createApplication(input)).rejects.toMatchObject({
    status: 403,
    code: "forbidden",
  });
});

test("reads the people an app can be handed to, with the search in the query", async () => {
  let seenPath = "";
  globalThis.fetch = async (path) => {
    seenPath = String(path);
    return Response.json({
      people: [{ id: "u-1", name: "王小明", username: "ming" }],
      roles: [{ id: "r-1", key: "team:0a1b2c3d", name: "影像組", members: 3 }],
    });
  };
  const candidates = await getAppOwnerCandidates("app-1", "  王 小 ");
  expect(new URL(seenPath, "https://portal.test").searchParams.get("query")).toBe("王 小");
  expect(seenPath.startsWith("/api/v1/admin/apps/app-1/owner-candidates?")).toBe(true);
  expect(candidates).toEqual({
    people: [{ id: "u-1", name: "王小明", username: "ming" }],
    roles: [{ id: "r-1", key: "team:0a1b2c3d", name: "影像組", members: 3 }],
  });

  await getAppOwnerCandidates("app-1", "");
  expect(seenPath).toBe("/api/v1/admin/apps/app-1/owner-candidates");

  globalThis.fetch = async () => Response.json({ people: [{ id: "u-1", name: 3 }] });
  await expect(getAppOwnerCandidates("app-1", "")).rejects.toThrow("API 回應格式不符");
});

test("a refused hand-off reads as one plain line", async () => {
  for (const [code, line] of [
    ["owner_not_member", "只能交給已啟用的實驗室成員。"],
    ["unknown_owner", "找不到這個人或角色，請重新選擇。"],
    ["role_not_held", "只能交給你所在的角色。"],
    ["infra_owner_admin_only", "INFRA 路由只能由管理員或「管理員」角色負責。"],
  ] as const) {
    let body: unknown;
    globalThis.fetch = async (_path, options) => {
      body = JSON.parse(String(options?.body));
      return Response.json({ error: code }, { status: 400 });
    };
    const failure = await updateApplication("app-1", { owner: { personId: "u-2" } }).catch(
      (error: unknown) => error,
    );
    expect(body).toEqual({ owner: { personId: "u-2" } });
    expect((failure as Error).message).toBe(line);
    expect(ownerErrorMessage(failure)).toBe(line);
  }
  expect(ownerErrorMessage(new Error("boom"))).toBe("暫時無法變更負責人。");
});
