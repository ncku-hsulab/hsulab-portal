import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { NasAccount } from "../../generated/prisma/client.ts";
import type { Config } from "../../lib/config.ts";
import { dsmRequest, dsmUser, NasError, passwordStrength, type DsmSession } from "./dsm.ts";
import { nasPasswordValue } from "./contracts.ts";

/** The only DSM groups Portal changes; each NAS tier is exactly one of them. */
export const nasGroups = { MEMBER: "hsulab_members", ADMIN: "administrators" } as const;

export const nasMarker = (config: Config, userId: string) =>
  `HsuLab Portal ${new URL(config.PUBLIC_ORIGIN).host}:${userId}`;
export function nasUsername(config: Config, userId: string, username: string): string {
  const suffix = createHash("sha256")
    .update(`${config.PUBLIC_ORIGIN}\0${userId}`)
    .digest("hex")
    .slice(0, 8);
  return `hsu_${
    username
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "")
      .slice(0, 17) || "user"
  }_${suffix}`;
}
export function assertOwnership(
  config: Config,
  account: NasAccount,
  remote: { uid: number; name: string; description: string },
): void {
  if (
    !account.username.startsWith("hsu_") ||
    remote.name !== account.username ||
    remote.description !== nasMarker(config, account.userId) ||
    (account.nasUid !== null && account.nasUid !== remote.uid)
  )
    throw new NasError("nas_account_not_owned");
}
export function acceptablePassword(
  password: string,
  identity: string[],
  strength: { score: number; entropy: number },
): boolean {
  const normalized = password.normalize("NFKC").toLowerCase();
  return (
    nasPasswordValue.safeParse(password).success &&
    strength.score === 4 &&
    strength.entropy >= 60 &&
    !identity
      .flatMap((value) =>
        value
          .normalize("NFKC")
          .toLowerCase()
          .split(/[^\p{L}\p{N}]+/u),
      )
      .some((part) => part.length >= 3 && normalized.includes(part))
  );
}
export const accountView = (account: NasAccount) => ({
  userId: account.userId,
  username: account.username,
  tier: account.tier,
  status: account.status,
  version: account.version,
  passwordSetAt: account.passwordSetAt?.toISOString() ?? null,
  errorCode: account.errorCode,
});

export async function applyNasAccount(
  config: Config,
  sid: DsmSession,
  account: NasAccount,
  email: string,
  enabled: boolean,
) {
  let remote;
  try {
    remote = await dsmUser(config, sid, account.username);
  } catch (error) {
    if (!(error instanceof NasError) || error.message !== "nas_api_3106" || account.nasUid !== null)
      throw error;
    if (!enabled) throw new NasError("nas_account_missing");
    await dsmRequest(
      config,
      "SYNO.Core.User",
      "create",
      {
        name: account.username,
        description: nasMarker(config, account.userId),
        email,
        password: randomBytes(40).toString("base64url"),
        expired: "now",
        notify_by_email: false,
      },
      sid,
    );
    remote = await dsmUser(config, sid, account.username);
  }
  assertOwnership(config, account, remote);
  // Disable before changing privilege. A partial promotion/demotion never leaves a usable account.
  await dsmRequest(
    config,
    "SYNO.Core.User",
    "set",
    { name: account.username, expired: "now" },
    sid,
  );
  for (const group of Object.values(nasGroups)) {
    const desired = enabled && group === nasGroups[account.tier];
    const membership = () =>
      dsmRequest(
        config,
        "SYNO.Core.Group.Member",
        "list",
        { group, ingroup: true, offset: 0, limit: -1 },
        sid,
      );
    const memberSchema = z.object({ users: z.array(z.object({ name: z.string() })) });
    if (
      memberSchema
        .parse(await membership())
        .users.some((user) => user.name === account.username) === desired
    )
      continue;
    const result = await dsmRequest(
      config,
      "SYNO.Core.Group.Member",
      "change",
      {
        group,
        add_member: desired ? [account.username] : [],
        remove_member: desired ? [] : [account.username],
      },
      sid,
    );
    const checked = z.object({ errors: z.array(z.unknown()).optional() }).parse(result);
    if (checked.errors?.length) throw new NasError("nas_group_update_failed");
    const members = memberSchema.parse(await membership());
    if (members.users.some((user) => user.name === account.username) !== desired)
      throw new NasError("nas_group_verification_failed");
  }
  if (enabled)
    await dsmRequest(
      config,
      "SYNO.Core.User",
      "set",
      { name: account.username, expired: "normal", email },
      sid,
    );
  const verified = await dsmUser(config, sid, account.username);
  assertOwnership(config, { ...account, nasUid: remote.uid }, verified);
  if ((verified.expired === "normal") !== enabled)
    throw new NasError("nas_state_verification_failed");
  return verified.uid;
}

export async function setNasPassword(
  config: Config,
  sid: DsmSession,
  account: NasAccount,
  password: string,
  identity: string[],
) {
  const remote = await dsmUser(config, sid, account.username);
  assertOwnership(config, account, remote);
  if (account.status !== "ACTIVE" || remote.expired !== "normal")
    throw new NasError("nas_account_disabled");
  if (!acceptablePassword(password, identity, await passwordStrength(config, sid, password)))
    throw new NasError("nas_password_too_weak");
  await dsmRequest(
    config,
    "SYNO.Core.User.PasswordPolicy",
    "check",
    { name: account.username, description: nasMarker(config, account.userId), password },
    sid,
  );
  try {
    await dsmRequest(config, "SYNO.Core.User", "set", { name: account.username, password }, sid);
  } catch (error) {
    // A lost response cannot establish whether DSM applied the password.
    if (error instanceof NasError && error.message.startsWith("nas_api_")) throw error;
    throw new NasError("nas_password_result_unknown");
  }
}
