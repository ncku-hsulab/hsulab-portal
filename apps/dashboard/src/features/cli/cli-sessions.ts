import type { components } from "@/api/schema.gen";
import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";

/**
 * The CLI sign-ins of the signed-in person (Portal `/api/v1/me/cli-sessions`). A session is
 * `full` (every command) or `connect` (Connect only). `machineId` is a label: the machine the
 * sign-in was made for, not authority over it.
 */
export type CliSession = components["schemas"]["CliSession"];

const parseList = parseAs(schemas.CliSessionList);

export async function listCliSessions(signal?: AbortSignal): Promise<CliSession[]> {
  return parseList(await request("/me/cli-sessions", { signal })).items;
}

/** 登出: the CLI on that device must sign in again. */
export async function revokeCliSession(id: string): Promise<void> {
  parseAs(schemas.CliSessionRevoked)(
    await request(`/me/cli-sessions/${encodeURIComponent(id)}/revoke`, { method: "POST" }),
  );
}

/** 只保留 Connect: a downgrade only; the session keeps Connect and loses every other command. */
export async function keepCliConnectOnly(id: string): Promise<void> {
  parseAs(schemas.CliSessionRescope)(
    await request(
      `/me/cli-sessions/${encodeURIComponent(id)}/scope`,
      jsonBody("PUT", { scope: "connect" }),
    ),
  );
}

export const cliScopeLabel: Record<CliSession["scope"], string> = {
  full: "完整權限",
  connect: "僅限 Connect",
};

/** 「HsuLab CLI」 for a session without a device label. */
export const cliSessionName = (session: Pick<CliSession, "deviceLabel">) =>
  session.deviceLabel?.trim() || "HsuLab CLI";
