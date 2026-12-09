import { m, useReducedMotion } from "motion/react";
import { useEffect, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError, createAutomationAccount } from "@/api/client";
import { isAssignedRole, type AdminUser } from "@/api/contract";
import { CheckRows } from "@ncku-hsulab/ui/choice-rows";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { FieldRow, Section, insetControl, Row } from "@ncku-hsulab/ui/list";
import { SaveBar } from "@ncku-hsulab/ui/settings-page";
import { StepHeading, StepList } from "@ncku-hsulab/ui/step-list";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { roleText } from "@/lib/roles";
import { ROSTER_ADMIN_FOOTNOTE, useRoleChoices } from "@/features/administrators/use-role-choices";
import { scrollContentTo } from "@ncku-hsulab/ui/lib/scroll-root";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { USERNAME } from "./new-user";

export const newAutomationSteps = [
  { title: "基本資料", info: "只能用金鑰登入 CLI，沒有 Email 與 Passkey。" },
  { title: "金鑰", info: "在跑測試的電腦執行 hsulab automation keygen，貼上它印出的公鑰。" },
  { title: "角色", info: "預設一般成員。管理員需要再確認一次。" },
  { title: "確認", info: "建立後立即可用。每次登入都會通知管理員。" },
] as const;

/** base64url of a raw 32-byte Ed25519 public key, as keygen prints it. */
const PUBLIC_KEY = /^[A-Za-z0-9_-]{43}$/;

/** sha256:<hex> of the raw key: the same ID `keygen` prints, so the two can be compared. */
function useKeyId(publicKey: string): string | null {
  const [keyId, setKeyId] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    setKeyId(null);
    if (!PUBLIC_KEY.test(publicKey)) return;
    const raw = Uint8Array.from(
      atob(publicKey.replace(/-/g, "+").replace(/_/g, "/") + "="),
      (char) => char.charCodeAt(0),
    );
    void crypto.subtle.digest("SHA-256", raw).then((digest) => {
      if (live)
        setKeyId(
          `sha256:${[...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("")}`,
        );
    });
    return () => {
      live = false;
    };
  }, [publicKey]);
  return keyId;
}

const problem = (text: string) => <span className="text-destructive">{text}</span>;

/** 新增自動化測試帳號: name, key, roles, review; the admin role asks once more. */
export function NewAutomationView({ onCreated }: { onCreated: (user: AdminUser) => void }) {
  const reduced = useReducedMotion();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [publicKey, setPublicKey] = useState("");
  const [keyLabel, setKeyLabel] = useState("");
  const [roles, setRoles] = useState<string[]>(["member"]);
  const { choices, rosterOwns } = useRoleChoices();
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const [confirmingAdmin, setConfirmingAdmin] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const reauth = useReauth();
  const keyId = useKeyId(publicKey.trim());
  const admin = roles.includes("admin");

  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    setError("");
    scrollContentTo(0);
  };
  const usernameProblem = username && !USERNAME.test(username) ? "英文字母開頭，3–32 個字元" : "";
  const keyProblem = publicKey.trim() && !PUBLIC_KEY.test(publicKey.trim()) ? "不是公鑰格式" : "";
  const blocked =
    step === 0
      ? !displayName.trim() || !USERNAME.test(username)
      : step === 1
        ? !PUBLIC_KEY.test(publicKey.trim()) || !keyLabel.trim()
        : step === 2
          ? roles.length === 0
          : false;

  async function create() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const user = await reauth(() =>
        createAutomationAccount({
          username: username.trim(),
          displayName: displayName.trim(),
          roles: roles.filter(isAssignedRole),
          publicKey: publicKey.trim(),
          keyLabel: keyLabel.trim(),
          ...(admin ? { confirmAdmin: true as const } : {}),
        }),
      );
      toast.success("已建立自動化測試帳號");
      onCreated(user);
    } catch (failure) {
      if (failure instanceof ReauthCancelled) return;
      if (failure instanceof ApiError && failure.code === "identity_exists") moveTo(0);
      if (failure instanceof ApiError && failure.code === "key_in_use") moveTo(1);
      setError(errorMessage(failure, "暫時無法建立帳號。"));
    } finally {
      setBusy(false);
      setConfirmingAdmin(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    if (step < newAutomationSteps.length - 1) moveTo(step + 1);
    else if (admin) setConfirmingAdmin(true);
    else void create();
  }

  const current = newAutomationSteps[step]!;
  return (
    <form onSubmit={submit} noValidate>
      <StepList
        steps={newAutomationSteps.map((item) => item.title)}
        current={step}
        onSelect={moveTo}
      />
      <StepHeading title={current.title} info={current.info} />
      <m.div
        key={step}
        initial={reduced ? false : { opacity: 0, x: direction * 24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {step === 0 && (
          <Section label="基本資料">
            <FieldRow id="new-bot-name" label="顯示名稱">
              <input
                id="new-bot-name"
                required
                maxLength={120}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="E2E 測試"
                className={insetControl}
              />
            </FieldRow>
            <FieldRow
              id="new-bot-username"
              label="使用者名稱"
              hint={usernameProblem ? problem(usernameProblem) : undefined}
            >
              <input
                id="new-bot-username"
                required
                maxLength={32}
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={usernameProblem ? true : undefined}
                value={username}
                onChange={(event) => setUsername(event.target.value.trim())}
                placeholder="e2e-bot"
                className={cn(insetControl, "font-mono")}
              />
            </FieldRow>
          </Section>
        )}
        {step === 1 && (
          <Section label="金鑰" footer={keyId ? `金鑰 ID ${keyId}` : "私鑰留在跑測試的電腦。"}>
            <FieldRow
              id="new-bot-key"
              label="公鑰"
              hint={keyProblem ? problem(keyProblem) : undefined}
            >
              <input
                id="new-bot-key"
                required
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={keyProblem ? true : undefined}
                value={publicKey}
                onChange={(event) => setPublicKey(event.target.value)}
                placeholder="keygen 印出的公鑰"
                className={cn(insetControl, "font-mono text-[13px]")}
              />
            </FieldRow>
            <FieldRow id="new-bot-key-label" label="名稱">
              <input
                id="new-bot-key-label"
                required
                maxLength={60}
                value={keyLabel}
                onChange={(event) => setKeyLabel(event.target.value)}
                placeholder="例如：實驗室 Mac"
                className={insetControl}
              />
            </FieldRow>
          </Section>
        )}
        {step === 2 && (
          <Section
            label="角色"
            footer={
              roles.length === 0 ? "至少選一個。" : rosterOwns ? ROSTER_ADMIN_FOOTNOTE : undefined
            }
          >
            <CheckRows options={choices} value={roles} onChange={setRoles} />
          </Section>
        )}
        {step === 3 && (
          <Section label="確認">
            {(
              [
                ["顯示名稱", displayName.trim(), 0],
                ["使用者名稱", `@${username}`, 0],
                ["金鑰", keyLabel.trim(), 1],
                ["角色", roleText(roles), 2],
              ] as const
            ).map(([name, value, at]) => (
              <Row key={name} label={name} value={value} chevron onClick={() => moveTo(at)} />
            ))}
          </Section>
        )}
      </m.div>
      <SaveBar
        label={step < newAutomationSteps.length - 1 ? "下一步" : "建立"}
        busy={busy}
        disabled={blocked}
        error={error}
        secondary={step > 0 ? { label: "上一步", onClick: () => moveTo(step - 1) } : undefined}
      />
      <ConfirmDialog
        open={confirmingAdmin}
        onOpenChange={setConfirmingAdmin}
        busy={busy}
        destructive
        title="給自動化帳號管理員權限？"
        description="拿到金鑰的人可以用管理員身分操作 CLI 與 HsuLab Connect。"
        confirmLabel="建立"
        onConfirm={() => void create()}
      />
    </form>
  );
}
