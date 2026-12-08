/** DEV ONLY. Types and helpers shared by the admin mock files (admin.ts). */
import type { IncomingMessage } from "node:http";

export type MockReply = { status: number; body: unknown } | undefined;
export type MockRequest = {
  path: string;
  method: string;
  url: URL;
  req: IncomingMessage;
  /** The JSON body (read once, on demand). */
  json: () => Promise<Record<string, unknown>>;
};
export type MockPerson = { id: string; username: string; name: string };
export type MockContext = {
  me: { id: string; username: string; displayName: string; email: string; roles: string[] };
  people: Record<string, MockPerson>;
};

export const HOUR = 3_600_000;
export const iso = (offsetMs = 0) => new Date(Date.now() + offsetMs).toISOString();
export const ok = (body: unknown, status = 200): MockReply => ({ status, body });

type MockOwner = { id: string; kind?: string; key?: string };

/** The API's list section rule (features/directory/sections.ts): category, member, uncategorized. */
export function mockSection(
  category: unknown,
  owner: MockOwner,
): "category" | "member" | "uncategorized" {
  const name = typeof category === "string" ? category.trim() : "";
  if (name && name !== "未分類") return "category";
  // The admin role's apps are the lab's (未分類); a person's or a team's are 成員的應用.
  return owner.kind === "role" && owner.key === "admin" ? "uncategorized" : "member";
}

/** The API's `mine` (ownsApp): the signed-in person owns it, or holds the owning role. */
export function mockMine(owner: MockOwner, context: MockContext): boolean {
  return owner.kind === "role"
    ? context.me.roles.includes(owner.key ?? "")
    : owner.id === context.me.id;
}
