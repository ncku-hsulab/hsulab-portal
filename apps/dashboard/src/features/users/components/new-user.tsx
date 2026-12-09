import { useQuery } from "@tanstack/react-query";
import { m, useReducedMotion } from "motion/react";
import { useDeferredValue, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError, createUser, getUsers } from "@/api/client";
import { isAssignedRole, type AdminUser } from "@/api/contract";
import { CheckRows } from "@ncku-hsulab/ui/choice-rows";
import { FieldRow, Section, insetControl, Row } from "@ncku-hsulab/ui/list";
import { SaveBar } from "@ncku-hsulab/ui/settings-page";
import { StepHeading, StepList } from "@ncku-hsulab/ui/step-list";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { roleText } from "@/lib/roles";
import { ROSTER_ADMIN_FOOTNOTE, useRoleChoices } from "@/features/administrators/use-role-choices";
import { scrollContentTo } from "@ncku-hsulab/ui/lib/scroll-root";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { NasChoiceList, nasLabel, type NasChoice } from "./user-views";

export const newUserSteps = [
  { title: "基本資料", info: "建立後寄出啟用通知；對方用 Email 驗證碼完成首次登入。" },
  { title: "角色", info: "至少一個。之後可在成員的「角色」調整。" },
  { title: "NAS 存取", info: "與 Portal 角色分開；待啟用帳號先保留權限，驗證 Email 後開通。" },
  { title: "確認", info: "建立後立刻寄出啟用通知，並開啟這個帳號。" },
] as const;

export const USERNAME = /^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Whether an account already uses this username or email, from the admin list's search: the
 * person learns it on the first step instead of after 建立.
 */
function useTaken(raw: string, field: "username" | "email", pattern: RegExp): boolean {
  const value = useDeferredValue(raw.trim().toLowerCase());
  const found = useQuery({
    queryKey: ["admin", "users", "taken", field, value],
    queryFn: async ({ signal }) =>
      (await getUsers(value, undefined, signal)).items.some(
        (user) => user[field].toLowerCase() === value,
      ),
    enabled: pattern.test(value),
    staleTime: 30_000,
  });
  return found.data === true && pattern.test(value);
}

const problem = (text: string) => <span className="text-destructive">{text}</span>;

/**
 * 新增成員 (docs/CONSOLE-IA.md §3.5): four short steps, a review, then the new account's page.
 * Every step is grouped rows; 下一步 and 建立 sit on the title's line (SaveBar).
 */
export function NewUserView({ onCreated }: { onCreated: (user: AdminUser) => void }) {
  const reduced = useReducedMotion();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<string[]>(["member"]);
  const { choices, rosterOwns } = useRoleChoices();
  const [nasTier, setNasTier] = useState<NasChoice>("NONE");
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const reauth = useReauth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const taken = {
    username: useTaken(username, "username", USERNAME),
    email: useTaken(email, "email", EMAIL),
  };
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    setError("");
    scrollContentTo(0);
  };
  const usernameProblem =
    username && !USERNAME.test(username)
      ? "英文字母開頭，3–32 個字元"
      : taken.username
        ? "已有人使用"
        : "";
  const emailProblem =
    email && !EMAIL.test(email.trim()) ? "請輸入完整的 Email" : taken.email ? "已有帳號使用" : "";
  const blocked =
    step === 0
      ? !displayName.trim() ||
        !USERNAME.test(username) ||
        !EMAIL.test(email.trim()) ||
        taken.username ||
        taken.email
      : step === 1
        ? roles.length === 0
        : false;

  async function create() {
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
      if (user.invitation === "accepted") toast.success("已建立，啟用通知已寄出");
      else toast.warning("已建立，但啟用通知未寄出。確認 Email 後按「重寄啟用通知」。");
      onCreated(user);
    } catch (failure) {
      if (failure instanceof ReauthCancelled) return;
      if (failure instanceof ApiError && failure.code === "identity_exists") moveTo(0);
      setError(errorMessage(failure, "暫時無法建立帳號。"));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (blocked) return;
    if (step < newUserSteps.length - 1) moveTo(step + 1);
    else void create();
  }

  const current = newUserSteps[step]!;
  return (
    <form onSubmit={submit} noValidate>
      <StepList steps={newUserSteps.map((item) => item.title)} current={step} onSelect={moveTo} />
      <StepHeading title={current.title} info={current.info} />
      {/* Steps only enter (docs/UI-PATTERNS.md §5): a fast 下一步 never leaves a blank. */}
      <m.div
        key={step}
        initial={reduced ? false : { opacity: 0, x: direction * 24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {step === 0 && (
          <Section label="基本資料">
            <FieldRow id="new-user-name" label="顯示名稱">
              <input
                id="new-user-name"
                required
                maxLength={120}
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                placeholder="王小明"
                className={insetControl}
              />
            </FieldRow>
            <FieldRow
              id="new-user-username"
              label="使用者名稱"
              hint={usernameProblem ? problem(usernameProblem) : undefined}
            >
              <input
                id="new-user-username"
                required
                maxLength={32}
                autoCapitalize="off"
                autoComplete="off"
                spellCheck={false}
                aria-invalid={usernameProblem ? true : undefined}
                value={username}
                onChange={(event) => setUsername(event.target.value.trim())}
                placeholder="xiaoming"
                className={cn(insetControl, "font-mono")}
              />
            </FieldRow>
            <FieldRow
              id="new-user-email"
              label="Email"
              hint={emailProblem ? problem(emailProblem) : undefined}
            >
              <input
                id="new-user-email"
                required
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="off"
                maxLength={254}
                aria-invalid={emailProblem ? true : undefined}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="name@example.com"
                className={insetControl}
              />
            </FieldRow>
          </Section>
        )}
        {step === 1 && (
          <Section
            label="角色"
            footer={
              roles.length === 0 ? "至少選一個。" : rosterOwns ? ROSTER_ADMIN_FOOTNOTE : undefined
            }
          >
            <CheckRows options={choices} value={roles} onChange={setRoles} />
          </Section>
        )}
        {step === 2 && (
          <Section label="NAS 存取">
            <NasChoiceList value={nasTier} onChange={setNasTier} />
          </Section>
        )}
        {step === 3 && (
          <Section label="確認">
            {(
              [
                ["顯示名稱", displayName.trim(), 0],
                ["使用者名稱", `@${username}`, 0],
                ["Email", email.trim(), 0],
                ["角色", roleText(roles), 1],
                ["NAS 存取", nasLabel(nasTier === "NONE" ? null : nasTier), 2],
              ] as const
            ).map(([name, value, at]) => (
              <Row key={name} label={name} value={value} chevron onClick={() => moveTo(at)} />
            ))}
          </Section>
        )}
      </m.div>
      <SaveBar
        label={step < newUserSteps.length - 1 ? "下一步" : "建立"}
        busy={busy}
        disabled={blocked}
        error={error}
        // Step one's way out is the nav bar's ‹ 成員.
        secondary={step > 0 ? { label: "上一步", onClick: () => moveTo(step - 1) } : undefined}
      />
    </form>
  );
}
