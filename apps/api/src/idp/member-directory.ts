import type { IncomingMessage, ServerResponse } from "node:http";
import type Provider from "oidc-provider";
import type { Adapter } from "oidc-provider";
import { centralSessionActive } from "./oidc-adapter.ts";
import type { Db } from "../lib/db.ts";
import { z } from "zod";

const querySchema = z
  .object({ query: z.string().trim().min(2).max(100).optional(), subject: z.uuid().optional() })
  .refine((value) => Boolean(value.query) !== Boolean(value.subject));

// Read-only directory for the website's authenticated administrator. Never expose
// credentials, roles or sessions in this contract. Pending accounts may be linked
// by an administrator; their email is a lookup label, not proof of ownership.
export async function serveMemberDirectory(
  req: IncomingMessage,
  res: ServerResponse,
  provider: Provider,
  db: Db,
  clientId: string,
  bindings: Pick<Adapter, "find">,
) {
  const reply = (status: number, body: unknown) => {
    res.writeHead(status, {
      "content-type": "application/json",
      "cache-control": "private, no-store",
      "x-content-type-options": "nosniff",
    });
    res.end(JSON.stringify(body));
  };
  if (req.method !== "GET") return reply(405, { error: "method_not_allowed" });
  const authorization = req.headers.authorization;
  if (!authorization?.startsWith("Bearer ") || authorization.length > 4096)
    return reply(401, { error: "unauthorized" });
  try {
    const token = await provider.AccessToken.find(authorization.slice(7));
    if (
      !token?.isValid ||
      token.clientId !== clientId ||
      !token.accountId ||
      !token.scopes.has("roles") ||
      !(await provider.Grant.find(token.grantId)) ||
      !(await centralSessionActive(db, bindings, token.grantId, token.accountId))
    )
      return reply(401, { error: "unauthorized" });
    const [actor, app] = await Promise.all([
      db.user.findUnique({
        where: { id: token.accountId },
        include: { roles: { include: { role: true } } },
      }),
      db.application.findUnique({
        where: { oidcClientId: clientId },
        include: { roles: { include: { role: true } } },
      }),
    ]);
    if (
      !actor ||
      actor.status !== "ACTIVE" ||
      !actor.emailVerifiedAt ||
      !actor.roles.some((r) => r.role.key === "website:admin") ||
      !app?.enabled ||
      app.type !== "OIDC" ||
      !app.roles.some((rule) => actor.roles.some((r) => r.roleId === rule.roleId))
    )
      return reply(403, { error: "forbidden" });
    const parsed = querySchema.safeParse(
      Object.fromEntries(new URL(req.url ?? "", "http://localhost").searchParams),
    );
    if (!parsed.success) return reply(400, { error: "invalid_query" });
    const { subject } = parsed.data;
    const query = parsed.data.query ?? "";
    const users = await db.user.findMany({
      where: {
        status: { in: ["ACTIVE", "PENDING"] },
        ...(subject
          ? { id: subject }
          : {
              OR: [
                { username: { contains: query, mode: "insensitive" } },
                { displayName: { contains: query, mode: "insensitive" } },
                { email: { equals: query, mode: "insensitive" } },
              ],
            }),
      },
      orderBy: { username: "asc" },
      take: 20,
      select: { id: true, displayName: true, username: true, email: true },
    });
    return reply(200, {
      items: users.map((u) => ({
        subject: u.id,
        displayName: u.displayName,
        username: u.username,
        email: u.email,
      })),
    });
  } catch {
    return reply(503, { error: "unavailable" });
  }
}
