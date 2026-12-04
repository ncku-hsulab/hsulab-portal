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

/** The API's list section rule (features/directory/sections.ts): category, member, uncategorized. */
export function mockSection(
  category: unknown,
  owner: { id: string; kind?: string } | null | undefined,
  context: MockContext,
): "category" | "member" | "uncategorized" {
  const name = typeof category === "string" ? category.trim() : "";
  if (name && name !== "未分類") return "category";
  if (owner?.kind === "role") return "member";
  const admins = [context.people.li?.id, context.me.roles.includes("admin") ? context.me.id : ""];
  if (owner && !admins.includes(owner.id)) return "member";
  return "uncategorized";
}
