import type { Adapter, AdapterPayload } from "oidc-provider";
import type { Db } from "../../lib/db.ts";
import { isActiveSession, sessionDigest, sessionToken } from "../../lib/security.ts";
import { countSession } from "../auth/sign-in.ts";
import { CLI_SESSION_SECONDS, cliSessionLabel } from "./client.ts";
import { readApprovedLink, type ApprovedLink } from "./device-link-approval.ts";

type AuthMethod = Parameters<Db["session"]["create"]>[0]["data"]["authMethod"];
type Factor = NonNullable<Parameters<Db["session"]["create"]>[0]["data"]["factor"]>;
type ApprovingSession = {
  id: string;
  userId: string;
  authMethod: AuthMethod;
  verifiedAt: Date;
  /** The factor that verified the approving browser session: the CLI session carries it too. */
  factor: Factor;
};
/** A CLI session's scope: FULL for `hsulab login`, CONNECT for the `connect` scope only. */
export type CliScopeName = "FULL" | "CONNECT";
export type CliDevice = {
  name: string | null;
  ipAddress: string | null;
  flow: "browser" | "device";
  /** Absent in approvals made before scopes existed: those are full. */
  scope?: CliScopeName;
  /** The enrolled machine the sign-in named (lowercase UUID), or null. */
  machineId?: string | null;
};

/** How long an approval waits for the CLI to redeem its code before it lapses. */
export const CLI_PENDING_SECONDS = 600;

/**
 * What 核准 records until the CLI redeems its code: who approved (and from which browser
 * session), and the device. Stored as the grant's binding; it carries no `sessionId`, so no
 * token of the grant is accepted anywhere while it is pending.
 */
export type PendingCliApproval = {
  approvedBy: string;
  userId: string;
  authMethod: AuthMethod;
  verifiedAt: string;
  /** Absent in approvals stored before factors were recorded: those count as email. */
  factor?: Factor;
  device: CliDevice;
  /** 核准並加入簽名裝置: the passkey-signed device link, handed to the CLI with its tokens. */
  deviceLink?: ApprovedLink;
};

export function pendingBinding(
  grantId: string,
  approving: ApprovingSession,
  device: CliDevice,
  deviceLink?: ApprovedLink,
) {
  const pending: PendingCliApproval = {
    approvedBy: approving.id,
    userId: approving.userId,
    authMethod: approving.authMethod,
    verifiedAt: approving.verifiedAt.toISOString(),
    factor: approving.factor,
    device,
    ...(deviceLink && { deviceLink }),
  };
  return { grantId, cli: true, pending };
}

function readPending(binding: AdapterPayload | undefined | void): PendingCliApproval | null {
  if (binding?.cli !== true || typeof binding.sessionId === "string") return null;
  const pending = binding.pending as Partial<PendingCliApproval> | undefined;
  if (
    typeof pending?.approvedBy !== "string" ||
    typeof pending.userId !== "string" ||
    typeof pending.authMethod !== "string" ||
    typeof pending.verifiedAt !== "string" ||
    !pending.device
  )
    return null;
  return pending as PendingCliApproval;
}

/** A pending approval of this person whose approving browser session is still active. */
export async function pendingApproval(
  db: Db,
  binding: AdapterPayload | undefined | void,
  accountId: string,
): Promise<PendingCliApproval | null> {
  const pending = readPending(binding);
  if (!pending || pending.userId !== accountId) return null;
  const approving = await db.session.findUnique({
    where: { id: pending.approvedBy },
    select: {
      userId: true,
      revokedAt: true,
      expiresAt: true,
      recoveryOnly: true,
      user: { select: { status: true, mfaRecoveryRequired: true } },
    },
  });
  return isActiveSession(approving) && approving.userId === accountId ? pending : null;
}

/**
 * The scope of a CLI grant, whether it is still pending or already a session: the approval's
 * scope, or the session's row (lowered by 降權, never raised). Null when the grant is not a CLI
 * grant. A session without a row is full (every sign-in before the rows existed).
 */
export async function cliGrantScope(
  db: Db,
  bindings: Pick<Adapter, "find">,
  grantId: string,
): Promise<CliScopeName | null> {
  const binding = await bindings.find(grantId);
  if (binding?.cli !== true) return null;
  const pending = readPending(binding);
  if (pending) return pending.device.scope ?? "FULL";
  if (typeof binding.sessionId !== "string") return null;
  const row = await db.cliSession.findUnique({
    where: { sessionId: binding.sessionId },
    select: { scope: true },
  });
  return row?.scope ?? "FULL";
}

/**
 * Turns a pending approval into the CLI's own session, once the CLI has redeemed its code:
 * the session, its audit event and the 30-day binding. False when the approval lapsed, the
 * approving browser signed out or the account changed; the caller then revokes the grant.
 * `{ deviceLink }` when the approval also signed a device link (returned once: the binding
 * that replaces the pending approval does not keep it).
 */
export async function activateCliGrant(
  db: Db,
  bindings: Pick<Adapter, "find" | "upsert">,
  grantId: string,
  accountId: string,
): Promise<false | { deviceLink: ApprovedLink | null }> {
  const binding = await bindings.find(grantId);
  if (binding?.cli === true && typeof binding.sessionId === "string") return { deviceLink: null };
  const pending = await pendingApproval(db, binding, accountId);
  if (!pending) return false;
  const sessionId = await createCliSession(
    db,
    {
      id: pending.approvedBy,
      userId: pending.userId,
      authMethod: pending.authMethod,
      verifiedAt: new Date(pending.verifiedAt),
      factor: pending.factor ?? "EMAIL",
    },
    pending.device,
    grantId,
  );
  await bindings.upsert(grantId, { grantId, sessionId, cli: true }, CLI_SESSION_SECONDS);
  return { deviceLink: readApprovedLink(pending.deviceLink) };
}

/**
 * A separate central session for one CLI sign-in. It is listed under 登入裝置 like any other
 * session, so revoking it (or disabling the account, or signing out everywhere) ends the CLI's
 * tokens, while signing the approving browser out does not. Its raw token is never revealed:
 * nothing can present it as a cookie.
 */
export async function createCliSession(
  db: Db,
  approving: ApprovingSession,
  device: CliDevice,
  grantId: string,
): Promise<string> {
  const now = new Date();
  return db.$transaction(async (tx) => {
    const created = await tx.session.create({
      data: {
        userId: approving.userId,
        tokenHash: sessionDigest(sessionToken()),
        authMethod: approving.authMethod,
        // The CLI is exactly as fresh, and as strong, as the sign-in that approved it, never "now".
        verifiedAt: approving.verifiedAt,
        factor: approving.factor,
        expiresAt: new Date(now.getTime() + CLI_SESSION_SECONDS * 1000),
        userAgent: cliSessionLabel(device.name),
        // Never asked to approve a sign-in (lib/device.ts isCliSession).
        acceptsSignInRequests: false,
        ipAddress: device.ipAddress?.slice(0, 64) ?? null,
      },
      select: { id: true },
    });
    countSession("cli", false);
    await tx.cliSession.create({
      data: {
        sessionId: created.id,
        userId: approving.userId,
        grantId,
        scope: device.scope ?? "FULL",
        machineId: device.machineId ?? null,
        deviceLabel: device.name?.slice(0, 120) ?? null,
      },
    });
    await tx.auditEvent.create({
      data: {
        actorId: approving.userId,
        action: "cli.authorize",
        targetType: "session",
        targetId: created.id,
        outcome: "success",
        detail: {
          flow: device.flow,
          approvedBy: approving.id,
          scope: device.scope ?? "FULL",
          ...(device.machineId ? { machineId: device.machineId } : {}),
        },
      },
    });
    return created.id;
  });
}
