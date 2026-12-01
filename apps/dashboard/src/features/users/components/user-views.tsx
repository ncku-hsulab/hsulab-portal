import {
  HardDrive,
  KeyRound,
  Link2,
  Mail,
  MonitorSmartphone,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  ToggleRight,
  UsersRound,
} from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  getUser,
  getUserSecurity,
  resetUserMfa,
  updateUser,
  type UpdateUserInput,
} from "@/api/client";
import { isAssignedRole, type AdminUser } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { DataState } from "@/components/page-layout";
import { providerLabel } from "@/components/provider-icons";
import { ChoiceList, Field, Group, RoleChips, SaveBar } from "@/components/settings-page";
import type { Tone } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { rowsClass } from "@/components/rows";
import { useResource } from "@/hooks/use-resource";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { roleChoices, roleText } from "@/lib/roles";
import { viewPath, type UserSection, type UserTab, type View } from "../lib/views";
import { SectionTitle } from "./section-title";

export const statusLabel = { PENDING: "待啟用", ACTIVE: "啟用", DISABLED: "停用" } as const;
export const statusTone: Record<AdminUser["status"], Tone> = {
  PENDING: "warn",
  ACTIVE: "good",
  DISABLED: "neutral",
};
export const sessionsInfo =
  "帳號狀態、角色或 NAS 存取變更成功後，會登出此人的所有裝置；若變更的是你自己，也需要重新登入。";
export const nasChoices = [
  { value: "NONE", label: "不開通", hint: "不允許 NAS 存取；既有帳號與檔案保留" },
  { value: "MEMBER", label: "NAS 一般成員", hint: "依 NAS 成員群組的資料夾權限" },
  { value: "ADMIN", label: "NAS 管理員", hint: "可管理 DSM 與所有共享資料夾" },
] as const;
export type NasChoice = (typeof nasChoices)[number]["value"];
export const nasLabel = (tier: AdminUser["nasTier"]) =>
  nasChoices.find((choice) => choice.value === (tier ?? "NONE"))!.label;

export function NasChoiceList({
  value,
  onChange,
}: {
  value: NasChoice;
  onChange: (tier: NasChoice) => void;
}) {
  return (
    <ChoiceList name="user-nas-tier" value={value} onChange={onChange} options={[...nasChoices]} />
  );
}

/** Loads one account; the list may not hold it (search, paging, a direct link). */
export function useUser(id: string) {
  const load = useCallback((signal: AbortSignal) => getUser(id, signal), [id]);
  return useResource(load, ["admin", "user", id], true, true);
}

export function useUserSecurity(id: string) {
  const load = useCallback((signal: AbortSignal) => getUserSecurity(id, signal), [id]);
  return useResource(load, ["admin", "user-security", id], true, true);
}

/** 概覽: who this is, each fact one tap from where it changes. */
export function UserOverviewTab({ user, go }: { user: AdminUser; go: (view: View) => void }) {
  const [security] = useUserSecurity(user.id);
  const passkeys = security.status === "ready" ? security.value.passkeys : null;
  const section = (name: UserSection) => viewPath({ name: "section", id: user.id, section: name });
  const tab = (name: UserTab) => viewPath({ name: "user", id: user.id, tab: name });
  const open = (href: string) => {
    const tail = href.split("/").at(-1) as UserSection | UserTab;
    if (tail === "username" || tail === "email" || tail === "status")
      go({ name: "section", id: user.id, section: tail });
    else go({ name: "user", id: user.id, tab: tail as UserTab });
  };
  return (
    <>
      <Group title="帳號" info={`${sessionsInfo}使用者名稱變更會保留 Portal 登入。`}>
        <DrillList
          label="帳號"
          onOpen={open}
          items={[
            {
              href: section("username"),
              icon: UsersRound,
              title: "使用者名稱",
              summary: `@${user.username}`,
            },
            { href: section("email"), icon: Mail, title: "Email", summary: user.email },
            {
              href: section("status"),
              icon: ToggleRight,
              title: "帳號狀態",
              summary: statusLabel[user.status],
            },
          ]}
        />
      </Group>
      <Group title="存取">
        <DrillList
          label="存取"
          onOpen={open}
          items={[
            { href: tab("roles"), icon: ShieldCheck, title: "角色", summary: roleText(user.roles) },
            {
              href: tab("security"),
              icon: KeyRound,
              title: "登入與安全",
              summary:
                passkeys === null ? "…" : passkeys ? `${passkeys} 把 Passkey` : "沒有 Passkey",
            },
            {
              href: tab("nas"),
              icon: HardDrive,
              title: "NAS 存取",
              summary: nasLabel(user.nasTier),
            },
          ]}
        />
      </Group>
    </>
  );
}

/** 登入與安全: counts and states only, never the factors themselves; reset the authenticator. */
export function UserSecurityTab({
  user,
  currentUserId,
  go,
}: {
  user: AdminUser;
  currentUserId: string;
  go: (view: View) => void;
}) {
  const [security, reload] = useUserSecurity(user.id);
  const value = security.status === "ready" ? security.value : null;
  return (
    <>
      <SectionTitle title="登入與安全" info="只顯示數量與狀態，不會顯示驗證因素本身。" />
      {!value ? (
        <DataState
          status={security.status === "error" ? "error" : "loading"}
          message={security.status === "error" ? security.message : undefined}
          onRetry={reload}
          rows={2}
        />
      ) : (
        <dl className={rowsClass}>
          {[
            {
              icon: KeyRound,
              label: "Passkey",
              text: value.passkeys ? `${value.passkeys} 把` : "無",
              warn: value.passkeys === 0 && user.status === "ACTIVE",
            },
            {
              icon: Smartphone,
              label: "驗證器",
              text: value.totpEnabled
                ? `已啟用 · 剩 ${value.recoveryCodesRemaining} 組復原碼`
                : "未啟用",
            },
            {
              icon: Link2,
              label: "連結的帳號",
              text: value.identities.length
                ? value.identities.map((provider) => providerLabel[provider]).join("、")
                : "無",
            },
            { icon: MonitorSmartphone, label: "有效登入", text: `${value.activeSessions} 個` },
          ].map(({ icon: Icon, label, text, warn }) => (
            <div key={label} className="flex min-h-14 items-center gap-3 px-4 py-3 text-[15px]">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <dt className="text-muted-foreground">{label}</dt>
              <dd className={`ml-auto min-w-0 truncate text-right ${warn ? "text-warning" : ""}`}>
                {text}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {value?.passkeys === 0 && user.status === "ACTIVE" && (
        <p className="mt-3 px-1 text-[13px] text-pretty text-muted-foreground">
          此人還沒有 Passkey，只能用 Email 驗證碼登入。Passkey 需要本人在自己的裝置上新增。
        </p>
      )}
      {value?.totpEnabled && user.id !== currentUserId && (
        <div className="mt-6">
          <Button
            variant="ghost"
            className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => go({ name: "section", id: user.id, section: "mfa" })}
          >
            <RotateCcw />
            重設驗證器
          </Button>
        </div>
      )}
    </>
  );
}

export type UserChange = "status" | "roles" | "nas" | "mfa";

/**
 * One change to one account, with its own confirmation and authorization flow. 角色 and NAS
 * are tabs (the form stays after saving); 帳號狀態 and 重設驗證器 return to their tab.
 */
export function UserChangeForm({
  user,
  change,
  currentUserId,
  onDone,
  onChanged,
}: {
  user: AdminUser;
  change: UserChange;
  currentUserId: string;
  /** After a successful change. */
  onDone: () => void;
  onChanged: () => void;
}) {
  const otherRoles = user.roles.some((role) => !isAssignedRole(role));
  const [status, setStatus] = useState<AdminUser["status"]>(user.status);
  const [roles, setRoles] = useState<string[]>(user.roles);
  const [expectedRoles] = useState(user.roles);
  const [expectedNasTier] = useState(user.nasTier ?? null);
  const [nasTier, setNasTier] = useState<NasChoice>(expectedNasTier ?? "NONE");
  const [reason, setReason] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const self = user.id === currentUserId;
  const reauth = useReauth();
  const desiredNasTier = nasTier === "NONE" ? null : nasTier;

  const input: UpdateUserInput =
    change === "status"
      ? status !== user.status
        ? { status }
        : {}
      : change === "roles" &&
          !otherRoles &&
          (roles.length !== user.roles.length || roles.some((role) => !user.roles.includes(role)))
        ? { roles: roles.filter(isAssignedRole), expectedRoles }
        : change === "nas" && desiredNasTier !== expectedNasTier
          ? { nasTier: desiredNasTier, expectedNasTier }
          : {};
  const changed = Object.keys(input).length > 0;
  const invalid = change === "roles" && roles.length === 0;

  async function apply() {
    if (busy) return;
    if (change === "nas") setConfirming(false);
    setBusy(true);
    setError("");
    try {
      if (change === "mfa") {
        await resetUserMfa(user.id, reason.trim());
        toast.success("已重設驗證器並登出此人的所有裝置，通知信已寄出");
      } else if (change === "nas") {
        await reauth(() => updateUser(user.id, input));
        toast.success("已儲存 NAS 權限，等待系統同步");
      } else {
        await updateUser(user.id, input);
        toast.success(self ? "已更新，請重新登入" : "已更新，此人的裝置已登出");
      }
      onChanged();
      onDone();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法完成變更。"));
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setConfirming(true);
  }

  return (
    <form onSubmit={submit}>
      {change === "nas" && (
        <>
          <SectionTitle
            title="NAS 存取"
            description={`與 Portal 角色分開設定。待啟用帳號先保留權限，完成 email 驗證後自動開通；停用帳號不會取得 NAS 存取。${sessionsInfo}`}
          />
          <NasChoiceList value={nasTier} onChange={setNasTier} />
        </>
      )}
      {change === "status" && (
        <>
          <SectionTitle
            title="帳號狀態"
            info={`誤停用且尚未驗證 Email 的帳號可恢復為待啟用，再重寄通知；完成 Email 驗證才能啟用。最後一位啟用中的管理員不能停用。${sessionsInfo}`}
          />
          <ChoiceList
            name="user-status"
            value={status}
            onChange={setStatus}
            options={[
              { value: "PENDING", label: "待啟用", hint: "恢復首次登入流程，仍須驗證 Email" },
              { value: "ACTIVE", label: "啟用", hint: "可以登入與使用應用" },
              { value: "DISABLED", label: "停用", hint: "不能登入，所有裝置登出" },
            ]}
          />
        </>
      )}
      {change === "roles" && (
        <>
          <SectionTitle
            title="角色"
            info={`至少保留一個角色；最後一位管理員不能移除管理員角色。${sessionsInfo}`}
          />
          <RoleChips label="角色" roles={roleChoices} value={roles} onChange={setRoles} />
          {otherRoles && (
            <p className="mt-3 text-sm text-warning">
              此帳號另有這裡不支援編輯的角色；為避免覆蓋，請改由主機管理者調整。
            </p>
          )}
        </>
      )}
      {change === "mfa" && (
        <>
          <SectionTitle
            title="重設驗證器"
            info="會移除驗證器與所有復原碼，並登出此人的所有裝置；此人重新登入後需要自行重新設定。系統會寄通知信並記錄原因。"
          />
          <Field id="mfa-reason" label="原因">
            <Textarea
              id="mfa-reason"
              value={reason}
              maxLength={200}
              rows={3}
              onChange={(event) => setReason(event.target.value)}
              placeholder="例如：成員遺失手機，已當面確認身分"
              className="rounded-xl bg-card text-[15px]"
            />
          </Field>
        </>
      )}
      <SaveBar
        label={change === "mfa" ? "重設" : "儲存"}
        busy={busy}
        disabled={
          change === "mfa"
            ? reason.trim().length < 2
            : !changed || invalid || (change === "roles" && otherRoles)
        }
        error={error}
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        busy={busy}
        destructive={
          change === "mfa" || (change === "nas" ? nasTier !== "MEMBER" : status === "DISABLED")
        }
        title={
          change === "mfa"
            ? `重設「${user.displayName}」的驗證器？`
            : change === "nas"
              ? `變更「${user.displayName}」的 NAS 權限？`
              : change === "status"
                ? `變更「${user.displayName}」的帳號狀態？`
                : `變更「${user.displayName}」的角色？`
        }
        description={
          change === "mfa"
            ? "驗證器與復原碼會被移除，此人的所有裝置會登出。"
            : change === "nas"
              ? `NAS 權限：${nasLabel(expectedNasTier)} → ${nasLabel(desiredNasTier)}。${nasTier === "ADMIN" ? "此人將能管理 DSM 與所有共享資料夾。" : nasTier === "NONE" ? "既有 NAS 帳號與檔案保留，系統將停用存取。" : "依 NAS 成員群組權限存取。"}系統會自動同步。${self ? "你也需要重新登入。" : "此人的所有裝置會登出。"}`
              : change === "status"
                ? `狀態：${statusLabel[user.status]} → ${statusLabel[status]}。${self ? "你也需要重新登入。" : "此人的所有裝置會登出。"}`
                : `角色：${roleText(user.roles)} → ${roleText(roles)}。${self ? "你也需要重新登入。" : "此人的所有裝置會登出。"}`
        }
        confirmLabel={change === "mfa" ? "重設驗證器" : "套用變更"}
        onConfirm={() => void apply()}
      />
    </form>
  );
}
