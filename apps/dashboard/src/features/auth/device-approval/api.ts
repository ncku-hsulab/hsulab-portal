import { jsonBody, request } from "@/api/client";
import { parseMe, record, text, integer, type Me } from "@/api/contract";
import { UserFacingError } from "@/lib/errors";

/**
 * 用其他裝置核准登入. The new device starts a sign-in (the answer is the same for every
 * identity) and waits; another signed-in device of the account taps the matching number and
 * confirms with a Passkey.
 */

export type Started = { requestId: string; number: number; expiresAt: string };
export type RequestState = "pending" | "approved" | "denied" | "mismatch" | "expired" | "cancelled";
const states: readonly RequestState[] = [
  "pending",
  "approved",
  "denied",
  "mismatch",
  "expired",
  "cancelled",
];
const state = (value: unknown): RequestState => {
  const found = states.find((item) => item === value);
  if (!found) throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  return found;
};

const writeHeaders = { "X-Requested-With": "XMLHttpRequest" };

/** `humanToken`: the Turnstile token from the email form, once the human check is wired in. */
export async function startSignIn(identity: string, humanToken?: string): Promise<Started> {
  const data = record(
    await request(
      "/auth/sign-in/start",
      jsonBody("POST", humanToken ? { identity, humanToken } : { identity }),
    ),
  );
  return {
    requestId: text(data.requestId),
    number: integer(data.number),
    expiresAt: text(data.expiresAt),
  };
}

/** Waits up to 25 s on the server for a change; `approved` comes with the signed-in account. */
export async function waitForApproval(
  id: string,
  signal: AbortSignal,
): Promise<{ state: RequestState; me?: Me }> {
  const data = record(
    await request(`/auth/sign-in/requests/${encodeURIComponent(id)}`, { signal }),
  );
  const current = state(data.state);
  return current === "approved" ? { state: current, me: parseMe(data.user) } : { state: current };
}

/** 改寄驗證碼 / 重新寄送: stops asking the devices and mails the code. */
export async function mailCodeInstead(id: string): Promise<void> {
  await request(`/auth/sign-in/requests/${encodeURIComponent(id)}/email`, {
    method: "POST",
    headers: writeHeaders,
  });
}

export type ApprovalRequest = {
  id: string;
  device: string;
  ipAddress: string | null;
  createdAt: string;
  expiresAt: string;
  choices: number[];
  state: RequestState;
  hasPasskey: boolean;
};

function parseRequest(value: unknown): ApprovalRequest {
  const data = record(value);
  if (!Array.isArray(data.choices) || typeof data.hasPasskey !== "boolean")
    throw new UserFacingError("API 回應格式不符。請確認前後端契約。");
  return {
    id: text(data.id),
    device: text(data.device),
    ipAddress: data.ipAddress === null ? null : text(data.ipAddress),
    createdAt: text(data.createdAt),
    expiresAt: text(data.expiresAt),
    choices: data.choices.map(integer),
    state: state(data.state),
    hasPasskey: data.hasPasskey,
  };
}

/** Open requests this device may approve; also renews this device's presence. */
export async function openApprovalRequests(signal?: AbortSignal): Promise<ApprovalRequest[]> {
  const data = record(await request("/me/sign-in-requests", { signal }));
  if (!Array.isArray(data.requests)) throw new UserFacingError("API 回應格式不符。");
  return data.requests.map(parseRequest);
}

export async function approvalRequest(id: string, signal?: AbortSignal): Promise<ApprovalRequest> {
  return parseRequest(await request(`/me/sign-in-requests/${encodeURIComponent(id)}`, { signal }));
}

export async function approvalOptions(
  id: string,
  number: number,
): Promise<{ challengeId: string; options: unknown }> {
  const data = record(
    await request(
      `/me/sign-in-requests/${encodeURIComponent(id)}/options`,
      jsonBody("POST", { number }),
    ),
  );
  return { challengeId: text(data.challengeId), options: data.options };
}

export async function approve(
  id: string,
  input: { number: number; challengeId: string; credential: PublicKeyCredentialJSON },
): Promise<void> {
  await request(`/me/sign-in-requests/${encodeURIComponent(id)}/approve`, jsonBody("POST", input));
}

export async function deny(id: string): Promise<void> {
  await request(`/me/sign-in-requests/${encodeURIComponent(id)}/deny`, {
    method: "POST",
    headers: writeHeaders,
  });
}

export type ApprovalSetting = { enabled: boolean; thisDevice: boolean };
function parseSetting(value: unknown): ApprovalSetting {
  const data = record(value);
  if (typeof data.enabled !== "boolean" || typeof data.thisDevice !== "boolean")
    throw new UserFacingError("API 回應格式不符。");
  return { enabled: data.enabled, thisDevice: data.thisDevice };
}
export async function approvalSetting(signal?: AbortSignal): Promise<ApprovalSetting> {
  return parseSetting(await request("/me/security/device-approval", { signal }));
}
export async function setApprovalEnabled(enabled: boolean): Promise<ApprovalSetting> {
  return parseSetting(await request("/me/security/device-approval", jsonBody("PUT", { enabled })));
}
export async function setThisDeviceAccepts(accepts: boolean): Promise<ApprovalSetting> {
  return parseSetting(
    await request("/me/sessions/current/sign-in-requests", jsonBody("PUT", { accepts })),
  );
}
