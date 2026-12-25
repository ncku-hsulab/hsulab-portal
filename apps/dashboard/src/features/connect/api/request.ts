import { UserFacingError } from "@/lib/errors";
import { trackRequest } from "@/lib/slow-requests";
import { CONNECT_ORIGIN, getConnectToken, invalidateConnectToken } from "./token";

/**
 * Connect's own request function (proposal finding 1). Unlike Portal's `request()`, a 401 from
 * Connect never ends the Portal session: the token is refreshed once and the call retried, then
 * it fails as a Connect error. The HTTP status is kept as `httpStatus`, not `status`, so Portal's
 * query cache (which signs out on any error with `status: 401`) leaves it alone.
 */

export type Problem = {
  code?: string;
  title?: string;
  detail?: string;
  currentVersion?: number;
};

export class ConnectError extends UserFacingError {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly code?: string,
    /** No answer, or a 5xx: the section shows 「暫時無法連線」 instead of an error. */
    public readonly unreachable = false,
    public readonly problem: Problem = {},
    /** Seconds from `Retry-After` on a 429. */
    public readonly retryAfter?: number,
  ) {
    super(message);
  }
}

export const isConnectError = (error: unknown): error is ConnectError =>
  error instanceof ConnectError;

/** 停止簽署 is permanent (relays and daemons refuse the key by ID): the way on is another Passkey. */
export const RETIRED_PASSKEY =
  "這把 Passkey 已停止簽署過，不能再當新的起點。請改用另一把，或新增一把 Passkey。";

const messages: Record<string, string> = {
  not_a_signer: "只有擁有者或簽署者可以變更。",
  admin_required: "只有管理員可以這麼做。",
  request_not_pending: "這個請求已經處理過了。",
  request_expired: "這個請求已過期。",
  request_pending: "這台機器已有一個等待核准的請求，可在「存取請求」查看或取消。",
  already_granted: "你已經有這些存取了。",
  undo_expired: "已經無法復原。對方可以重新請求。",
  request_not_denied: "這個請求沒有被拒絕，或已經復原了。",
  not_the_decider: "只有拒絕的人可以復原。",
  device_key_mismatch: "核准綁定的裝置和請求的裝置不一致，沒有任何變更。請重新整理後再核准。",
  device_key_unsupported: "這個裝置無法用來請求存取。請從已登入的電腦執行 hsulab 重新請求。",
  grant_missing: "簽署內容沒有包含這個請求的存取，沒有任何變更。請重新整理後再核准。",
  enrollment_expired: "這組代碼已過期，請在機器上重新執行。",
  enrollment_consumed: "這台機器已經加入了。",
  device_code_mismatch: "代碼不正確，請比對終端機上的代碼。",
  machine_name_taken: "這個名稱已被使用，請換一個。",
  no_signer_chain: "你還沒開啟簽署。到 Passkey 開啟後再繼續。",
  signer_not_in_previous_set: "這台機器還不接受這把 Passkey 的簽署。",
  signer_revoked: "這個裝置已停止簽署，請改用其他裝置。",
  webauthn_user_verification_missing: "Passkey 沒有確認是你本人，請再試一次。",
  grant_resurrected: "已撤銷的存取不能重新加入。請重新分享。",
  command_pending: "已有指令在等待執行。",
  command_in_flight: "機器已經收到這個指令，無法取消。",
  kind_fixed: "這組代碼來自實驗室加入權杖，類型不能變更。",
  kind_mismatch: "類型和簽署內容不一致，請重新簽署。",
  no_admin_signers: "沒有可以簽署的管理員，無法加入實驗室機器。",
  genesis_signers: "實驗室的簽署者剛有變動，請重新載入後再簽署。",
  grantee_chain_mismatch: "有一位分享對象重新開啟過簽署。請編輯他的分享，再儲存一次。",
  mesh_authority_changed: "這台機器換過擁有者或金鑰，要重新加入才能繼續。",
  mesh_review_required: "有一筆 SSH 分享還沒選帳號。到「分享」選好再繼續。",
  machine_link_required: "缺少機器連結，請重新載入後再簽署。",
  machine_link_mismatch: "機器金鑰和終端機上的不一致，已停止。",
  recent_verification_required: "需要先確認是你本人。",
  removal_replayed: "這份刪除已經送出過了。",
  account_removal_stale: "這份刪除已過期，請重新簽署。",
  account_not_mapped: "你的存取沒有對應這個帳號。",
  shared_server_disabled: "這台機器沒有開啟自動建立帳號。",
  account_invalid: "帳號名稱不正確。",
  confirmation_not_pending: "這個建立請求已經處理過了。",
  confirmation_expired: "這個建立請求已過期，請在終端機重新連線。",
  portal_key_pin_rollback: "這台機器已經信任較新的入口金鑰，不需要再確認。",
  portal_key_pin_invalid: "入口金鑰清單格式不符，已停止。",
  enrollment_approval_invalid: "加入內容沒有通過檢查，請重新載入後再簽署。",
  device_chain_seq_mismatch: "能簽署的裝置剛有變動，請重新載入後再簽署。",
  device_prev_hash_mismatch: "能簽署的裝置剛有變動，請重新載入後再簽署。",
  device_key_duplicate: "這個裝置已經能簽署。",
  root_key_revoked: RETIRED_PASSKEY,
  device_key_revoked: RETIRED_PASSKEY,
  request_used: "這個代碼已經使用過了。",
  passkey_not_registered: "這把 Passkey 不在你的帳號裡，請改用另一把。",
  chain_root_unbound: "原本的簽署已失效，請到 Passkey 重新開啟簽署。",
  chain_exists: "簽署剛有變動，請重新整理。",
  account_removal_pending: "帳號刪除還在等機器回報，請稍後再移除。",
  account_removal_not_done: "機器沒有刪除帳號，所以沒有移除機器。",
  account_removal_required: "缺少帳號刪除，請重新簽署。",
};

function messageFor(status: number, problem: Problem): string {
  if (problem.code && messages[problem.code]) return messages[problem.code]!;
  if (status === 401) return "HsuLab Connect 不接受目前的登入，請重新整理頁面。";
  if (status === 403) return "你沒有執行這項操作的權限。";
  if (status === 404) return "找不到，或你沒有權限查看。";
  if (status === 409) return "狀態已經變更，請重新整理後再試。";
  if (status === 422) return "內容沒有通過檢查，沒有任何變更。";
  if (status === 429) return "操作太頻繁，請稍後再試。";
  return "HsuLab Connect 暫時無法處理，請稍後再試。";
}

export const unreachable = () =>
  new ConnectError("HsuLab Connect 暫時無法連線。", 0, "unreachable", true);

export type ConnectInit = {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
  /** Let the request finish after the page goes away (a closing terminal tab ends its key). */
  keepalive?: boolean;
};

async function send(path: string, init: ConnectInit, token: string): Promise<Response> {
  const url = `${CONNECT_ORIGIN}/api/v1${path}`;
  const done = trackRequest("connect", url, init.method ?? "GET");
  return fetch(url, {
    method: init.method ?? "GET",
    // Bearer in the header only; Connect never reads cookies (design §4.3).
    credentials: "omit",
    cache: "no-store",
    signal: init.signal,
    keepalive: init.keepalive,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(init.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  }).then(
    (response) => {
      done(response.status);
      return response;
    },
    (failure: unknown) => {
      done(null);
      throw failure;
    },
  );
}

export async function connectRequest(path: string, init: ConnectInit = {}): Promise<unknown> {
  let response: Response | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    let token: string;
    try {
      token = (await getConnectToken()).accessToken;
    } catch (failure) {
      // The Portal exchange itself failed; Portal's own errors (e.g. a sign-out) already ran.
      if (failure instanceof UserFacingError && "status" in failure && failure.status === 401)
        throw failure;
      throw unreachable();
    }
    try {
      response = await send(path, init, token);
    } catch (failure) {
      if (init.signal?.aborted) throw failure;
      throw unreachable();
    }
    if (response.status !== 401) break;
    invalidateConnectToken();
  }
  if (!response) throw unreachable();
  if (response.status === 204) return null;
  if (response.ok) return response.json();
  const body: unknown = await response.json().catch(() => undefined);
  const problem: Problem = typeof body === "object" && body !== null ? (body as Problem) : {};
  if (response.status >= 500)
    throw new ConnectError(
      messageFor(response.status, problem),
      response.status,
      problem.code,
      true,
    );
  const retry = Number(response.headers.get("Retry-After"));
  throw new ConnectError(
    messageFor(response.status, problem),
    response.status,
    problem.code,
    false,
    problem,
    Number.isFinite(retry) && retry > 0 ? retry : undefined,
  );
}
