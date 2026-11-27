import {
  KeyRound,
  Link2,
  MonitorSmartphone,
  RotateCcw,
  Smartphone,
  ToggleRight,
  HardDrive,
  Mail,
  UsersRound,
} from "lucide-react";
import { useCallback, useState, type FormEvent } from "react";
import { toast } from "sonner";
import {
  createUser,
  getUser,
  getUserSecurity,
  resetUserMfa,
  updateUser,
  sendUserInvitation,
  type UpdateUserInput,
} from "@/api/client";
import { isAssignedRole, type AdminUser } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { InitialAvatar } from "@/components/initial-avatar";
import { DataState } from "@/components/page-layout";
import { providerLabel } from "@/components/provider-icons";
import {
  ChoiceList,
  Field,
  Group,
  RoleChips,
  SaveBar,
  settingsInput,
  SubHeader,
} from "@/components/settings-page";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useResource } from "@/hooks/use-resource";
import { UsernameEditor } from "@/features/account/components/username-editor";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { roleChoices, roleText } from "@/lib/roles";
import { viewPath, type UserSection, type View } from "../lib/views";
import { UserEmailSection } from "./user-email";

export const statusLabel = { PENDING: "待啟用", ACTIVE: "啟用", DISABLED: "停用" } as const;
const listClass = "divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card";
const sessionsInfo =
  "帳號狀態、角色或 NAS 存取變更成功後，會登出此人的所有裝置；若變更的是你自己，也需要重新登入。";
const nasChoices = [
  { value: "NONE", label: "不開通", hint: "不允許 NAS 存取；既有帳號與檔案保留" },
  { value: "MEMBER", label: "NAS 一般成員", hint: "依 NAS 成員群組的資料夾權限" },
  { value: "ADMIN", label: "NAS 管理員", hint: "可管理 DSM 與所有共享資料夾" },
] as const;
type NasChoice = (typeof nasChoices)[number]["value"];
const nasLabel = (tier: AdminUser["nasTier"]) =>
  nasChoices.find((choice) => choice.value === (tier ?? "NONE"))!.label;

function NasChoiceList({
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

/** One account: who, its state at a glance, each change one tap away on its own page. */
export function UserView({
  user,
  currentUserId,
  go,
  back,
}: {
  user: AdminUser;
  currentUserId: string;
  go: (view: View) => void;
  back: () => void;
}) {
  const load = useCallback((signal: AbortSignal) => getUserSecurity(user.id, signal), [user.id]);
  const [security, reloadSecurity] = useResource(
    load,
    ["admin", "user-security", user.id],
    true,
    true,
  );
  const section = (name: UserSection) => viewPath({ name: "section", id: user.id, section: name });
  const value = security.status === "ready" ? security.value : null;
  const [sending, setSending] = useState(false);
  async function invite() {
    setSending(true);
    try {
      await sendUserInvitation(user.id);
      toast.success("寄信服務已接受啟用通知，請收件人檢查信箱");
    } catch (failure) {
      toast.error(errorMessage(failure, "啟用通知未能寄出。請確認 Email 地址，稍後再重寄。"));
    } finally {
      setSending(false);
    }
  }
  return (
    <>
      <SubHeader back="帳號與角色" onBack={back} title={user.displayName} />
      <div className="-mt-3 mb-5 flex items-start gap-3 sm:items-center">
        <InitialAvatar name={user.displayName} className="size-11" />
        <div className="flex min-w-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-3">
          <div className="min-w-0 text-sm">
            <p className="truncate font-medium">@{user.username}</p>
            <p className="text-muted-foreground wrap-anywhere">{user.email}</p>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <StatusBadge
              label={statusLabel[user.status]}
              tone={user.status === "ACTIVE" ? "good" : "warn"}
            />
            {user.status === "PENDING" && (
              <Button
                type="button"
                variant="outline"
                disabled={sending}
                onClick={() => void invite()}
              >
                {sending ? "寄送中…" : "重寄啟用通知"}
              </Button>
            )}
          </div>
        </div>
      </div>

      <Group title="設定" info={`${sessionsInfo}使用者名稱變更會保留 Portal 登入。`}>
        <DrillList
          label="帳號設定"
          onOpen={(href) =>
            go({ name: "section", id: user.id, section: href.split("/").at(-1) as UserSection })
          }
          items={[
            {
              href: section("nas"),
              icon: HardDrive,
              title: "NAS 存取",
              summary: nasLabel(user.nasTier),
            },
            {
              href: section("username"),
              icon: UsersRound,
              title: "使用者名稱",
              summary: `@${user.username}`,
            },
            {
              href: section("email"),
              icon: Mail,
              title: "Email",
              summary: user.email,
            },
            {
              href: section("status"),
              icon: ToggleRight,
              title: "帳號狀態",
              summary: statusLabel[user.status],
            },
            {
              href: section("roles"),
              icon: UsersRound,
              title: "角色",
              summary: roleText(user.roles),
            },
          ]}
        />
      </Group>

      <Group title="登入方式" info="只顯示數量與狀態，不會顯示驗證因素本身。">
        {!value ? (
          <DataState
            status={security.status === "error" ? "error" : "loading"}
            message={security.status === "error" ? security.message : undefined}
            onRetry={reloadSecurity}
            rows={2}
          />
        ) : (
          <dl className={listClass}>
            {[
              {
                icon: Smartphone,
                label: "驗證器",
                text: value.totpEnabled
                  ? `已啟用 · 剩 ${value.recoveryCodesRemaining} 組復原碼`
                  : "未啟用",
              },
              {
                icon: KeyRound,
                label: "Passkey",
                text: value.passkeys ? `${value.passkeys} 把` : "無",
              },
              {
                icon: Link2,
                label: "連結的帳號",
                text: value.identities.length
                  ? value.identities.map((provider) => providerLabel[provider]).join("、")
                  : "無",
              },
              { icon: MonitorSmartphone, label: "有效登入", text: `${value.activeSessions} 個` },
            ].map(({ icon: Icon, label, text }) => (
              <div key={label} className="flex min-h-14 items-center gap-3 px-4 py-3 text-[15px]">
                <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="ml-auto min-w-0 truncate text-right">{text}</dd>
              </div>
            ))}
          </dl>
        )}
      </Group>

      {value?.totpEnabled && user.id !== currentUserId && (
        <Group>
          <Button
            variant="ghost"
            className="w-full justify-start rounded-2xl px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => go({ name: "section", id: user.id, section: "mfa" })}
          >
            <RotateCcw />
            重設驗證器
          </Button>
        </Group>
      )}
    </>
  );
}

/** One change to one account, with its own confirmation and authorization flow. */
export function UserSectionView({
  user,
  section,
  currentUserId,
  back,
  onChanged,
  onMeChanged,
}: {
  user: AdminUser;
  section: UserSection;
  currentUserId: string;
  back: () => void;
  onChanged: () => void;
  onMeChanged: () => Promise<void>;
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
    section === "status"
      ? status !== user.status
        ? { status }
        : {}
      : section === "roles" &&
          !otherRoles &&
          (roles.length !== user.roles.length || roles.some((role) => !user.roles.includes(role)))
        ? { roles: roles.filter(isAssignedRole), expectedRoles }
        : section === "nas" && desiredNasTier !== expectedNasTier
          ? { nasTier: desiredNasTier, expectedNasTier }
          : {};
  const changed = Object.keys(input).length > 0;
  const invalid = section === "roles" && roles.length === 0;

  async function apply() {
    if (busy) return;
    if (section === "nas") setConfirming(false);
    setBusy(true);
    setError("");
    try {
      if (section === "mfa") {
        await resetUserMfa(user.id, reason.trim());
        toast.success("已重設驗證器並登出此人的所有裝置，通知信已寄出");
      } else if (section === "nas") {
        await reauth(() => updateUser(user.id, input));
        toast.success("已儲存 NAS 權限，等待系統同步");
      } else {
        await updateUser(user.id, input);
        toast.success(self ? "已更新，請重新登入" : "已更新，此人的裝置已登出");
      }
      onChanged();
      back();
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

  if (section === "email") return <UserEmailSection user={user} back={back} />;

  if (section === "username")
    return (
      <>
        <SubHeader
          back={user.displayName}
          onBack={back}
          title="使用者名稱"
          info="變更後使用新名稱登入；帳號 ID、SSO 關聯與現有登入保持不變。"
        />
        <UsernameEditor
          key={user.username}
          username={user.username}
          userId={user.id}
          onChanged={async () => {
            if (self) await onMeChanged();
            onChanged();
            back();
          }}
        />
      </>
    );

  return (
    <form onSubmit={submit}>
      {section === "nas" && (
        <>
          <SubHeader
            back={user.displayName}
            onBack={back}
            title="NAS 存取"
            description={`與 Portal 角色分開設定。待啟用帳號先保留權限，完成 email 驗證後自動開通；停用帳號不會取得 NAS 存取。${sessionsInfo}`}
          />
          <NasChoiceList value={nasTier} onChange={setNasTier} />
        </>
      )}
      {section === "status" && (
        <>
          <SubHeader
            back={user.displayName}
            onBack={back}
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
      {section === "roles" && (
        <>
          <SubHeader
            back={user.displayName}
            onBack={back}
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
      {section === "mfa" && (
        <>
          <SubHeader
            back={user.displayName}
            onBack={back}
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
        label={section === "mfa" ? "重設" : "儲存"}
        busy={busy}
        disabled={
          section === "mfa"
            ? reason.trim().length < 2
            : !changed || invalid || (section === "roles" && otherRoles)
        }
        error={error}
      />
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        busy={busy}
        destructive={
          section === "mfa" || (section === "nas" ? nasTier !== "MEMBER" : status === "DISABLED")
        }
        title={
          section === "mfa"
            ? `重設「${user.displayName}」的驗證器？`
            : section === "nas"
              ? `變更「${user.displayName}」的 NAS 權限？`
              : section === "status"
                ? `變更「${user.displayName}」的帳號狀態？`
                : `變更「${user.displayName}」的角色？`
        }
        description={
          section === "mfa"
            ? "驗證器與復原碼會被移除，此人的所有裝置會登出。"
            : section === "nas"
              ? `NAS 權限：${nasLabel(expectedNasTier)} → ${nasLabel(desiredNasTier)}。${nasTier === "ADMIN" ? "此人將能管理 DSM 與所有共享資料夾。" : nasTier === "NONE" ? "既有 NAS 帳號與檔案保留，系統將停用存取。" : "依 NAS 成員群組權限存取。"}系統會自動同步。${self ? "你也需要重新登入。" : "此人的所有裝置會登出。"}`
              : section === "status"
                ? `狀態：${statusLabel[user.status]} → ${statusLabel[status]}。${self ? "你也需要重新登入。" : "此人的所有裝置會登出。"}`
                : `角色：${roleText(user.roles)} → ${roleText(roles)}。${self ? "你也需要重新登入。" : "此人的所有裝置會登出。"}`
        }
        confirmLabel={section === "mfa" ? "重設驗證器" : "套用變更"}
        onConfirm={() => void apply()}
      />
    </form>
  );
}

/** A new central account; it starts pending and no invitation is sent from here. */
export function NewUserView({
  back,
  onCreated,
}: {
  back: () => void;
  onCreated: (user: AdminUser) => void;
}) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<string[]>(["member"]);
  const [nasTier, setNasTier] = useState<NasChoice>("NONE");
  const reauth = useReauth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const validUsername = /^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/.test(username);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const user = await reauth(() =>
        createUser({
          username: username.trim(),
          displayName: displayName.trim(),
          email: email.trim(),
          roles: roles.filter(isAssignedRole),
          nasTier: nasTier === "NONE" ? null : nasTier,
        }),
      );
      if (user.invitation === "accepted") toast.success("已建立；寄信服務已接受啟用通知");
      else toast.warning("帳號已建立，但啟用通知未寄出。請確認 Email 地址，再按「重寄啟用通知」。");
      onCreated(user);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        setError(errorMessage(failure, "暫時無法建立帳號。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <SubHeader
        back="帳號與角色"
        onBack={back}
        title="新增帳號"
        info="建立後會寄出啟用通知。收件人可用 Email 驗證碼完成首次登入並啟用帳號。"
      />
      <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
        <Field id="new-user-name" label="顯示名稱">
          <Input
            id="new-user-name"
            required
            maxLength={120}
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            className={settingsInput}
          />
        </Field>
        <Field
          id="new-user-username"
          label="使用者名稱"
          info="英文字母開頭，3–32 個英數字、點、底線或連字號；用來登入與辨識。"
        >
          <Input
            id="new-user-username"
            required
            maxLength={32}
            autoCapitalize="off"
            autoComplete="off"
            spellCheck={false}
            value={username}
            onChange={(event) => setUsername(event.target.value.trim())}
            className={`${settingsInput} font-mono`}
          />
        </Field>
        <Field id="new-user-email" label="Email">
          <Input
            id="new-user-email"
            required
            type="email"
            inputMode="email"
            autoComplete="off"
            maxLength={254}
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className={settingsInput}
          />
        </Field>
        <Field label="角色">
          <RoleChips label="角色" roles={roleChoices} value={roles} onChange={setRoles} />
        </Field>
        <Field label="NAS 存取">
          <NasChoiceList value={nasTier} onChange={setNasTier} />
          <p className="text-[13px] text-muted-foreground">
            待啟用帳號先保留所選權限，完成 email 驗證後自動開通 NAS。NAS 管理員與 Portal
            管理員角色分開授予。
          </p>
        </Field>
      </div>
      <SaveBar
        label="建立帳號"
        busy={busy}
        disabled={!validUsername || !displayName.trim() || !email.trim() || roles.length === 0}
        error={error}
      />
    </form>
  );
}
