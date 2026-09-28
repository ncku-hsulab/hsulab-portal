import { Fingerprint, Shield } from "lucide-react";
import { useState } from "react";
import {
  getPasskeys,
  getSessions,
  revokeAllSessions,
  revokePasskey,
  revokeSession,
} from "../api/client";
import type { AccountSession, Me } from "../api/contract";
import { passkeyError, registerPasskey } from "../passkeys";
import { useResource } from "../useResource";
import { DataState, formatDate, NotConnected, PageHeading, Panel, StatusPill } from "../ui";

export function AccountPage({ me }: { me: Me }) {
  return (
    <>
      <PageHeading title="我的帳號" />
      <div className="grid gap-5 lg:grid-cols-[1.45fr_1fr]">
        <Panel className="p-7 sm:p-9">
          <div className="mb-8 flex items-center gap-4">
            <div
              className="flex size-14 items-center justify-center rounded-2xl bg-[#e4efdc] text-xl font-semibold text-[#355b3c]"
              aria-hidden="true"
            >
              {me.displayName.slice(0, 1)}
            </div>
            <div>
              <h2 className="text-xl font-semibold">{me.displayName}</h2>
              <p className="text-muted mt-1 text-sm">@{me.username}</p>
            </div>
          </div>
          <dl className="divide-y divide-line text-sm">
            <div className="flex flex-col gap-2 py-4 sm:flex-row sm:justify-between">
              <dt className="text-muted">帳號 ID</dt>
              <dd className="break-all font-mono text-xs">{me.id}</dd>
            </div>
            <div className="flex flex-col gap-2 py-4 sm:flex-row sm:justify-between">
              <dt className="text-muted">電子郵件</dt>
              <dd className="break-all">{me.email}</dd>
            </div>
            <div className="flex flex-col gap-2 py-4 sm:flex-row sm:items-center sm:justify-between">
              <dt className="text-muted">帳號狀態</dt>
              <dd>
                <StatusPill
                  label={{ ACTIVE: "啟用", PENDING: "待啟用", DISABLED: "停用" }[me.status]}
                  tone={me.status === "ACTIVE" ? "good" : "warn"}
                />
              </dd>
            </div>
          </dl>
        </Panel>
        <Panel className="p-7 sm:p-9">
          <div className="mb-6 flex size-10 items-center justify-center rounded-xl bg-[#e9eee7]">
            <Shield size={19} aria-hidden="true" />
          </div>
          <h2 className="text-lg font-semibold">平台角色</h2>
          <p className="text-muted mt-2 text-sm leading-6">
            角色由入口平台管理。各應用內的資料權限依該應用設定。
          </p>
          <div className="mt-6 flex flex-wrap gap-2">
            {me.roles.length ? (
              me.roles.map((role) => <StatusPill key={role} label={role} />)
            ) : (
              <span className="text-muted text-sm">未提供角色資訊</span>
            )}
          </div>
        </Panel>
      </div>
      <div className="mt-5">
        <NotConnected
          title="帳號連結尚未開放"
          description="GitHub、Discord 綁定與電子郵件變更目前不可用。"
        />
      </div>
    </>
  );
}

const authMethodLabels: Record<AccountSession["authMethod"], string> = {
  EMAIL: "電子郵件驗證",
  PASSKEY: "Passkey",
  GITHUB: "GitHub",
  DISCORD: "Discord",
};

export function SecurityPage({ onLogout }: { onLogout: () => void }) {
  const [passkeys, reloadPasskeys] = useResource(getPasskeys);
  const [sessions, reloadSessions] = useResource(getSessions);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [success, setSuccess] = useState(false);
  const [pendingPasskeyId, setPendingPasskeyId] = useState<string | null>(null);
  const [pendingSessionId, setPendingSessionId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [sessionError, setSessionError] = useState("");

  async function addPasskey() {
    setBusy(true);
    setMessage("");
    setSuccess(false);
    try {
      await registerPasskey();
      reloadPasskeys();
      setSuccess(true);
      setMessage("Passkey 已註冊。下次可以使用 Passkey 登入。");
    } catch (error) {
      setMessage(passkeyError(error));
    } finally {
      setBusy(false);
    }
  }

  async function removePasskey(id: string) {
    setBusy(true);
    setMessage("");
    try {
      await revokePasskey(id);
      setPendingPasskeyId(null);
      reloadPasskeys();
      setSuccess(true);
      setMessage("Passkey 已撤銷，不能再用它登入。裝置上可能仍會顯示這把 Passkey。");
    } catch (error) {
      setSuccess(false);
      setMessage(error instanceof Error ? error.message : "暫時無法撤銷 Passkey。");
    } finally {
      setBusy(false);
    }
  }

  async function removeSession(session: AccountSession) {
    setRevokingId(session.id);
    setSessionError("");
    try {
      await revokeSession(session.id);
      if (session.current) onLogout();
      else reloadSessions();
      setPendingSessionId(null);
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : "暫時無法撤銷登入紀錄。");
    } finally {
      setRevokingId(null);
    }
  }

  async function removeAllSessions() {
    setRevokingId("all");
    setSessionError("");
    try {
      await revokeAllSessions();
      onLogout();
    } catch (error) {
      setSessionError(error instanceof Error ? error.message : "暫時無法撤銷登入紀錄。");
    } finally {
      setRevokingId(null);
      setPendingSessionId(null);
    }
  }

  return (
    <>
      <PageHeading title="帳號安全" />
      <Panel className="flex flex-col gap-6 p-7 sm:flex-row sm:items-center sm:justify-between sm:p-9">
        <div>
          <div className="mb-5 flex size-10 items-center justify-center rounded-xl bg-[#e4efdc]">
            <Fingerprint size={20} aria-hidden="true" />
          </div>
          <h2 className="text-xl font-semibold">註冊 Passkey</h2>
          <p className="text-muted mt-2 max-w-xl text-sm leading-6">
            使用裝置解鎖或安全金鑰建立新的登入方式。伺服器要求近期登入；註冊完成後才可使用 Passkey
            登入。
          </p>
        </div>
        <button
          type="button"
          onClick={addPasskey}
          disabled={busy}
          className="min-h-11 shrink-0 rounded-full bg-forest px-6 text-sm font-semibold text-white hover:bg-[#314536] disabled:opacity-50"
        >
          {busy ? "註冊中…" : "註冊 Passkey"}
        </button>
      </Panel>
      {message &&
        (success ? (
          <output className="mt-4 block rounded-xl bg-[#e4efdc] px-5 py-4 text-sm text-[#2e653e]">
            {message}
          </output>
        ) : (
          <p role="alert" className="mt-4 rounded-xl bg-[#f8e1da] px-5 py-4 text-sm text-[#9c4734]">
            {message}
          </p>
        ))}
      <section className="mt-5" aria-labelledby="registered-passkeys">
        <h2 id="registered-passkeys" className="mb-3 text-lg font-semibold">
          已註冊的 Passkey
        </h2>
        {passkeys.status !== "ready" ? (
          <DataState
            status={passkeys.status}
            message={passkeys.status === "error" ? passkeys.message : undefined}
            onRetry={reloadPasskeys}
          />
        ) : passkeys.value.length === 0 ? (
          <Panel className="p-7 text-sm text-muted">目前尚未註冊 Passkey。</Panel>
        ) : (
          <Panel className="divide-y divide-line px-7">
            {passkeys.value.map((passkey) => (
              <div
                key={passkey.id}
                className="flex flex-wrap items-center justify-between gap-3 py-5"
              >
                <div>
                  <p className="font-semibold">
                    {passkey.deviceType === "multiDevice" ? "可同步 Passkey" : "裝置 Passkey"}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    建立於 {formatDate(passkey.createdAt)}
                    {passkey.lastUsedAt && ` · 最近使用 ${formatDate(passkey.lastUsedAt)}`}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {passkey.backedUp && <StatusPill label="已備份" tone="good" />}
                  {pendingPasskeyId === passkey.id ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void removePasskey(passkey.id)}
                        disabled={busy}
                        className="min-h-10 rounded-md bg-[#9c4734] px-4 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        確認撤銷
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingPasskeyId(null)}
                        disabled={busy}
                        className="min-h-10 rounded-md px-3 text-sm text-muted hover:bg-[#e9eee7] disabled:opacity-50"
                      >
                        取消
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setPendingPasskeyId(passkey.id)}
                      disabled={busy}
                      className="min-h-10 rounded-md px-3 text-sm font-semibold text-[#9c4734] hover:bg-[#f8e1da] disabled:opacity-50"
                    >
                      撤銷
                    </button>
                  )}
                </div>
              </div>
            ))}
          </Panel>
        )}
        <p className="mt-3 text-sm text-muted">
          撤銷 Passkey 不會結束已建立的登入；需要時請在下方撤銷登入紀錄。
        </p>
      </section>
      <section className="mt-5" aria-labelledby="active-sessions">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h2 id="active-sessions" className="text-lg font-semibold">
            有效登入
          </h2>
          {sessions.status === "ready" &&
            sessions.value.length > 0 &&
            (pendingSessionId === "all" ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void removeAllSessions()}
                  disabled={revokingId !== null}
                  className="min-h-10 rounded-md bg-[#9c4734] px-4 text-sm font-semibold text-white disabled:opacity-50"
                >
                  確認全部撤銷
                </button>
                <button
                  type="button"
                  onClick={() => setPendingSessionId(null)}
                  disabled={revokingId !== null}
                  className="min-h-10 rounded-md px-3 text-sm text-muted hover:bg-[#e9eee7] disabled:opacity-50"
                >
                  取消
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setPendingSessionId("all")}
                disabled={revokingId !== null}
                className="min-h-10 rounded-md px-3 text-sm font-semibold text-[#9c4734] hover:bg-[#f8e1da] disabled:opacity-50"
              >
                撤銷全部
              </button>
            ))}
        </div>
        {sessions.status !== "ready" ? (
          <DataState
            status={sessions.status}
            message={sessions.status === "error" ? sessions.message : undefined}
            onRetry={reloadSessions}
          />
        ) : sessions.value.length === 0 ? (
          <Panel className="p-7 text-sm text-muted">目前沒有有效的登入紀錄。</Panel>
        ) : (
          <Panel className="divide-y divide-line px-7">
            {sessions.value.map((session) => (
              <div
                key={session.id}
                className="flex flex-wrap items-center justify-between gap-4 py-5"
              >
                <div>
                  <p className="font-semibold">
                    {authMethodLabels[session.authMethod]}
                    {session.current && <span className="ml-2 text-xs text-muted">目前登入</span>}
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {formatDate(session.createdAt)} · 到期 {formatDate(session.expiresAt)}
                  </p>
                </div>
                {pendingSessionId === session.id ? (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void removeSession(session)}
                      disabled={revokingId !== null}
                      className="min-h-10 rounded-md bg-[#9c4734] px-4 text-sm font-semibold text-white disabled:opacity-50"
                    >
                      確認撤銷
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingSessionId(null)}
                      disabled={revokingId !== null}
                      className="min-h-10 rounded-md px-3 text-sm text-muted hover:bg-[#e9eee7] disabled:opacity-50"
                    >
                      取消
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setPendingSessionId(session.id)}
                    disabled={revokingId !== null}
                    className="min-h-10 rounded-md px-3 text-sm font-semibold text-[#9c4734] hover:bg-[#f8e1da] disabled:opacity-50"
                  >
                    撤銷
                  </button>
                )}
              </div>
            ))}
          </Panel>
        )}
        {sessionError && (
          <p role="alert" className="mt-3 rounded-xl bg-[#f8e1da] px-5 py-4 text-sm text-[#9c4734]">
            {sessionError}
          </p>
        )}
      </section>
      <div className="mt-5">
        <NotConnected
          title="其他安全設定尚未連接"
          description="驗證器、復原碼與裝置識別目前不可用。"
        />
      </div>
    </>
  );
}
