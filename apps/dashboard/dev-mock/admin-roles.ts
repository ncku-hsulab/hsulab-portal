/**
 * DEV ONLY. 系統設定 › 角色 for the mock Portal: team roles with members, the fixed system
 * roles, and the deletion preview (features/roles/routes.ts).
 */
import { ok, type MockContext, type MockReply, type MockRequest } from "./admin-shared";

type MockRole = { id: string; key: string; name: string; team: boolean; people: string[] };

let roles: MockRole[] | null = null;
export const roleId = (n: number) => `7e1f0c2a-4b3d-4e5f-8a6b-${String(n).padStart(12, "0")}`;

function seed(context: MockContext): MockRole[] {
  const wang = context.people.wang!.id;
  return [
    {
      id: roleId(1),
      key: "team:0a1b2c3d",
      name: "影像組",
      team: true,
      people: [context.me.id, wang],
    },
    { id: roleId(2), key: "team:4e5f6a7b", name: "機器人組", team: true, people: [wang] },
    { id: roleId(10), key: "member", name: "成員", team: false, people: [context.me.id, wang] },
    { id: roleId(11), key: "admin", name: "管理員", team: false, people: [context.me.id] },
    { id: roleId(12), key: "website:editor", name: "網站編輯", team: false, people: [] },
  ];
}

/** The mock's roles (team and system), seeded on first use. */
export function mockRoles(context: MockContext): MockRole[] {
  roles ??= seed(context);
  return roles;
}

/** A team role or the admin role as an app owner (`AppOwner` kind "role"). */
export function mockRoleOwner(context: MockContext, id: string) {
  const role = mockRoles(context).find(
    (item) => item.id === id && (item.team || item.key === "admin"),
  );
  return role ? { kind: "role" as const, id: role.id, key: role.key, name: role.name } : null;
}

const view = (role: MockRole) => ({
  id: role.id,
  key: role.key,
  name: role.name,
  team: role.team,
  members: role.people.length,
  apps: role.key === "team:0a1b2c3d" ? 1 : 0,
});

export async function adminRolesMock(
  request: MockRequest,
  context: MockContext,
): Promise<MockReply> {
  const parts = request.path.split("/").filter(Boolean);
  if (parts[0] !== "admin" || parts[1] !== "roles") return undefined;
  const list = mockRoles(context);
  const { method } = request;
  if (!parts[2]) {
    if (method === "GET") return ok({ roles: list.map(view) });
    if (method === "POST") {
      const name = String((await request.json()).name ?? "").trim();
      if (list.some((role) => role.name === name)) return ok({ error: "name_taken" }, 409);
      const role: MockRole = {
        id: crypto.randomUUID(),
        key: `team:${Math.random().toString(16).slice(2, 10)}`,
        name,
        team: true,
        people: [],
      };
      list.unshift(role);
      return ok(view(role), 201);
    }
  }
  const role = list.find((item) => item.id === parts[2]);
  if (!role) return ok({ error: "not_found" }, 404);
  const people = Object.values(context.people);
  const person = (id: string) =>
    id === context.me.id
      ? { id, name: context.me.displayName, username: context.me.username }
      : people.find((item) => item.id === id);
  if (!parts[3] && method === "GET")
    return ok({
      ...view(role),
      people: role.people.flatMap((id) => {
        const found = person(id);
        return found ? [{ id, name: found.name, username: found.username, status: "ACTIVE" }] : [];
      }),
      ownedApps:
        role.key === "team:0a1b2c3d"
          ? [{ id: "5d4c3b2a-1000-4000-8000-000000000004", name: "王小明的筆記" }]
          : [],
    });
  if (!role.team) return ok({ error: "system_role" }, 409);
  if (!parts[3] && method === "PATCH") {
    role.name = String((await request.json()).name ?? role.name);
    return ok({ ok: true });
  }
  if (parts[3] === "members" && method === "POST") {
    const userId = String((await request.json()).userId ?? "");
    if (!person(userId)) return ok({ error: "unknown_person" }, 400);
    if (!role.people.includes(userId)) role.people.push(userId);
    return ok({ ok: true });
  }
  if (parts[3] === "members" && parts[4] && method === "DELETE") {
    role.people = role.people.filter((id) => id !== parts[4]);
    return ok({ ok: true });
  }
  if (parts[3] === "deletion")
    return ok({
      name: role.name,
      members: role.people.length,
      ownedApps:
        role.key === "team:0a1b2c3d"
          ? [{ id: "5d4c3b2a-1000-4000-8000-000000000004", name: "王小明的筆記" }]
          : [],
      accessApps:
        role.key === "team:0a1b2c3d" ? [{ id: crypto.randomUUID(), name: "影像標註" }] : [],
      directoryApps: [],
      mailboxes: [],
      links: [],
    });
  if (parts[3] === "delete" && method === "POST") {
    roles = list.filter((item) => item.id !== role.id);
    return ok({ ok: true });
  }
  return undefined;
}
