import { ApiError, request } from "@/api/client";
import { record, text, items } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { errorMessage } from "@/lib/errors";

/** 系統設定 › 角色: team roles and the fixed system roles. */
export type Role = components["schemas"]["Role"];
export type RoleDetail = components["schemas"]["RoleDetail"];
export type RoleDeletion = components["schemas"]["RoleDeletion"];

const count = (value: unknown) => (typeof value === "number" ? value : 0);
const named = (value: unknown) =>
  items(value, (item) => {
    const data = record(item);
    return { id: text(data.id), name: text(data.name) };
  });

function parseRole(value: unknown): Role {
  const data = record(value);
  return {
    id: text(data.id),
    key: text(data.key),
    name: text(data.name),
    team: data.team === true,
    members: count(data.members),
    apps: count(data.apps),
  };
}

export async function loadRoles(signal: AbortSignal): Promise<Role[]> {
  return items(record(await request("/admin/roles", { signal })).roles, parseRole);
}

export async function loadRole(id: string, signal: AbortSignal): Promise<RoleDetail> {
  const data = record(await request(`/admin/roles/${encodeURIComponent(id)}`, { signal }));
  return {
    ...parseRole(data),
    people: items(data.people, (item) => {
      const person = record(item);
      return {
        id: text(person.id),
        name: text(person.name),
        username: text(person.username),
        status:
          person.status === "ACTIVE" || person.status === "DISABLED" ? person.status : "PENDING",
      };
    }),
    ownedApps: named(data.ownedApps),
  };
}

const json = (body: unknown) => ({
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

export async function createRole(name: string): Promise<Role> {
  return parseRole(await request("/admin/roles", { method: "POST", ...json({ name }) }));
}

export async function renameRole(id: string, name: string): Promise<void> {
  await request(`/admin/roles/${encodeURIComponent(id)}`, { method: "PATCH", ...json({ name }) });
}

export async function addRoleMember(id: string, userId: string): Promise<void> {
  await request(`/admin/roles/${encodeURIComponent(id)}/members`, {
    method: "POST",
    ...json({ userId }),
  });
}

export async function removeRoleMember(id: string, userId: string): Promise<void> {
  await request(`/admin/roles/${encodeURIComponent(id)}/members/${encodeURIComponent(userId)}`, {
    method: "DELETE",
  });
}

export async function roleDeletion(id: string): Promise<RoleDeletion> {
  const data = record(await request(`/admin/roles/${encodeURIComponent(id)}/deletion`));
  return {
    name: text(data.name),
    members: count(data.members),
    ownedApps: named(data.ownedApps),
    accessApps: named(data.accessApps),
    directoryApps: named(data.directoryApps),
    mailboxes: named(data.mailboxes),
    links: named(data.links),
  };
}

export async function deleteRole(id: string): Promise<void> {
  await request(`/admin/roles/${encodeURIComponent(id)}/delete`, { method: "POST" });
}

const roleErrors: Record<string, string> = {
  name_taken: "已經有同名的角色。",
  system_role: "系統角色不能修改或刪除。",
  unknown_person: "找不到這個人，請重新選擇。",
  not_found: "這個角色已被刪除。",
};

export function roleErrorMessage(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError && failure.code && roleErrors[failure.code])
    return roleErrors[failure.code]!;
  return errorMessage(failure, fallback);
}
