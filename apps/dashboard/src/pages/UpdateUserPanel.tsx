import { useState } from "react";
import type { UpdateUserInput } from "../api/client";
import type { AdminUser } from "../api/contract";
import { ActionButton, Panel } from "../ui";

type Role = NonNullable<UpdateUserInput["roles"]>[number];
type StatusChoice = "unchanged" | NonNullable<UpdateUserInput["status"]>;
const roles = ["member", "admin"] as const satisfies readonly Role[];

function isEditableRole(role: string): role is Role {
  return roles.some((candidate) => candidate === role);
}

export function UpdateUserPanel({
  user,
  busy,
  onSubmit,
  onCancel,
}: {
  user: AdminUser;
  busy: boolean;
  onSubmit: (input: UpdateUserInput) => Promise<void>;
  onCancel: () => void;
}) {
  const [statusChoice, setStatusChoice] = useState<StatusChoice>("unchanged");
  const [selectedRoles, setSelectedRoles] = useState<Role[]>(user.roles.filter(isEditableRole));
  const [confirming, setConfirming] = useState(false);
  const hasOtherRoles = user.roles.some((role) => !isEditableRole(role));
  const statusChanged = statusChoice !== "unchanged" && statusChoice !== user.status;
  const rolesChanged =
    !hasOtherRoles &&
    (selectedRoles.length !== user.roles.length ||
      selectedRoles.some((role) => !user.roles.includes(role)));
  const invalidRoles = rolesChanged && selectedRoles.length === 0;
  const hasChanges = (statusChanged || rolesChanged) && !invalidRoles;
  const input: UpdateUserInput = {
    ...(statusChanged ? { status: statusChoice } : {}),
    ...(rolesChanged ? { roles: selectedRoles } : {}),
  };

  function toggleRole(role: Role) {
    setSelectedRoles((current) =>
      current.includes(role) ? current.filter((value) => value !== role) : [...current, role],
    );
    setConfirming(false);
  }

  return (
    <Panel className="mt-6 p-6 sm:p-8">
      <h2 id="user-update-title" tabIndex={-1} className="text-xl font-semibold outline-none">
        管理「{user.displayName}」
      </h2>
      <p className="text-muted mt-2 text-sm">
        @{user.username} · {user.email}
      </p>
      <p className="text-muted mt-3 text-xs leading-6">
        選項根據目前載入的列表呈現；提交時伺服器會重新檢查實際角色、狀態與 email 驗證。
      </p>
      <div className="mt-6 grid gap-6 sm:grid-cols-2">
        <label className="block text-sm font-medium">
          帳號狀態
          <select
            value={statusChoice}
            disabled={busy}
            onChange={(event) => {
              const next = event.currentTarget.value;
              if (next === "unchanged" || next === "ACTIVE" || next === "DISABLED") {
                setStatusChoice(next);
                setConfirming(false);
              }
            }}
            className="mt-2 w-full rounded-xl border border-line bg-white px-4 py-3 outline-none focus:border-[#8aad59] disabled:opacity-50"
          >
            <option value="unchanged">維持現狀（{user.status}）</option>
            <option value="ACTIVE">啟用</option>
            <option value="DISABLED">停用</option>
          </select>
        </label>
        <fieldset>
          <legend className="text-sm font-medium">平台角色</legend>
          <div className="mt-3 flex flex-wrap gap-5">
            {roles.map((role) => (
              <label key={role} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={selectedRoles.includes(role)}
                  disabled={busy || hasOtherRoles}
                  onChange={() => toggleRole(role)}
                  className="size-4 accent-[#355b3c] disabled:opacity-50"
                />
                {role}
              </label>
            ))}
          </div>
          {hasOtherRoles && (
            <p className="text-muted mt-2 text-xs leading-5">
              此帳號另有目前契約不支援編輯的角色；為避免覆蓋，這裡只可變更狀態。
            </p>
          )}
          {invalidRoles && (
            <p role="alert" className="mt-2 text-xs text-[#9c4734]">
              至少須保留一個角色。
            </p>
          )}
        </fieldset>
      </div>
      <div className="text-muted mt-6 rounded-xl bg-paper px-5 py-4 text-sm leading-7">
        <p>最後一位啟用中的 admin 不可停用，也不可移除 admin 角色。</p>
        <p>未驗證 email 的帳號不可啟用；列表不提供驗證資訊，由伺服器判定。</p>
        <p>變更成功會撤銷該成員目前所有 sessions；若變更自己，也需要重新登入。</p>
      </div>
      {!confirming ? (
        <div className="mt-6 flex flex-wrap gap-3">
          <ActionButton disabled={busy || !hasChanges} onClick={() => setConfirming(true)}>
            檢視變更與影響
          </ActionButton>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="min-h-11 rounded-full border border-line px-5 text-sm hover:bg-paper disabled:opacity-50"
          >
            取消
          </button>
        </div>
      ) : (
        <div className="mt-6 rounded-xl border border-[#d9caa7] bg-[#fffaf0] p-5">
          <h3 className="font-semibold">請確認後再提交</h3>
          <dl className="mt-3 grid gap-2 text-sm sm:grid-cols-[5rem_1fr]">
            <dt className="text-muted">成員</dt>
            <dd>
              {user.displayName}（@{user.username}）
            </dd>
            <dt className="text-muted">狀態</dt>
            <dd>{input.status ? `${user.status} → ${input.status}` : "不變"}</dd>
            <dt className="text-muted">角色</dt>
            <dd>{input.roles ? `${user.roles.join(", ")} → ${input.roles.join(", ")}` : "不變"}</dd>
          </dl>
          <p className="mt-3 text-sm leading-6">
            伺服器成功更新後會撤銷此人的 sessions；失敗不會自動重送。
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <ActionButton disabled={busy} onClick={() => onSubmit(input)}>
              {busy ? "送出中…" : "確認更新並撤銷 sessions"}
            </ActionButton>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming(false)}
              className="min-h-11 rounded-full border border-line px-5 text-sm hover:bg-white disabled:opacity-50"
            >
              返回修改
            </button>
          </div>
        </div>
      )}
    </Panel>
  );
}
