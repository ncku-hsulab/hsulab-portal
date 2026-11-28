import type { Db } from "../../lib/db.ts";
import { sessionDigest, sessionToken } from "../../lib/security.ts";
import { CLI_SESSION_SECONDS, cliSessionLabel } from "./client.ts";

type ApprovingSession = {
  id: string;
  userId: string;
  authMethod: Parameters<Db["session"]["create"]>[0]["data"]["authMethod"];
  verifiedAt: Date;
};

/**
 * A separate central session for one CLI sign-in. It is listed under 登入裝置 like any other
 * session, so revoking it (or disabling the account, or signing out everywhere) ends the CLI's
 * tokens, while signing the approving browser out does not. Its raw token is never revealed:
 * nothing can present it as a cookie.
 */
export async function createCliSession(
  db: Db,
  approving: ApprovingSession,
  device: { name: unknown; ipAddress: string | null; flow: "browser" | "device" },
): Promise<string> {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const created = await tx.session.create({
      data: {
        userId: approving.userId,
        tokenHash: sessionDigest(sessionToken()),
        authMethod: approving.authMethod,
        // The CLI is exactly as fresh as the sign-in that approved it, never "now".
        verifiedAt: approving.verifiedAt,
        expiresAt: new Date(now.getTime() + CLI_SESSION_SECONDS * 1000),
        userAgent: cliSessionLabel(device.name),
        ipAddress: device.ipAddress?.slice(0, 64) ?? null,
      },
      select: { id: true },
    });
    await tx.auditEvent.create({
      data: {
        actorId: approving.userId,
        action: "cli.authorize",
        targetType: "session",
        targetId: created.id,
        outcome: "success",
        detail: { flow: device.flow, approvedBy: approving.id },
      },
    });
    return created.id;
  });
}
