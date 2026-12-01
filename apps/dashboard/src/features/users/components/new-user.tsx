import { useQuery } from "@tanstack/react-query";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useDeferredValue, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError, createUser, getUsers } from "@/api/client";
import { isAssignedRole, type AdminUser } from "@/api/contract";
import { Field, RoleChips, SaveBar, settingsInput } from "@/components/settings-page";
import { Input } from "@/components/ui/input";
import { rowsClass } from "@/components/rows";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { errorMessage } from "@/lib/errors";
import { roleChoices, roleText } from "@/lib/roles";
import { scrollContentTo } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";
import { NasChoiceList, nasLabel, type NasChoice } from "./user-views";
import { SectionTitle } from "./section-title";

export const newUserSteps = [
  { title: "基本資料", info: "建立後會寄出啟用通知；收件人用 Email 驗證碼完成首次登入。" },
  { title: "角色", info: "至少一個角色。之後隨時可以在成員的「角色」分頁調整。" },
  { title: "NAS 存取", info: "與 Portal 角色分開授予；待啟用帳號先保留權限，驗證 Email 後開通。" },
  { title: "確認", info: "建立後立刻寄出啟用通知，並開啟這個帳號的頁面。" },
] as const;

export const USERNAME = /^[a-zA-Z][a-zA-Z0-9._-]{2,31}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Whether an account already uses this username or email, from the admin list's search: the
 * person learns it on the first step instead of after 建立帳號.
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

/** 新增成員: four short steps, a review, then the new account's own page. */
export function NewUserView({ onCreated }: { onCreated: (user: AdminUser) => void }) {
  const reduced = useReducedMotion();
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [roles, setRoles] = useState<string[]>(["member"]);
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
      ? "英文字母開頭，3–32 個英數字、點、底線或連字號。"
      : taken.username
        ? "已有帳號使用這個使用者名稱。"
        : "";
  const emailProblem =
    email && !EMAIL.test(email.trim())
      ? "請輸入完整的 Email 地址。"
      : taken.email
        ? "已有帳號使用這個 Email。"
        : "";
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
      if (user.invitation === "accepted") toast.success("已建立；寄信服務已接受啟用通知");
      else toast.warning("帳號已建立，但啟用通知未寄出。請確認 Email 地址，再按「重寄啟用通知」。");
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
    <form onSubmit={submit}>
      <ol aria-label="步驟" className="mb-6 grid grid-cols-4 gap-1.5">
        {newUserSteps.map((item, index) => (
          <li key={item.title} aria-current={index === step ? "step" : undefined}>
            <button
              type="button"
              disabled={index > step}
              onClick={() => moveTo(index)}
              className="group block w-full text-left disabled:cursor-default"
            >
              <span
                className={cn(
                  "block h-1.5 rounded-full transition-colors",
                  index <= step ? "bg-primary" : "bg-muted",
                )}
              />
              <span
                className={cn(
                  "mt-2 hidden text-[12.5px] sm:block",
                  index === step ? "font-medium text-foreground" : "text-muted-foreground",
                )}
              >
                {index + 1}. {item.title}
              </span>
              <span className="sr-only">
                第 {index + 1} 步：{item.title}
                {index < step ? "（完成）" : ""}
              </span>
            </button>
          </li>
        ))}
      </ol>
      <SectionTitle title={current.title} info={current.info} />
      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <m.div
          key={step}
          initial={reduced ? false : { opacity: 0, x: direction * 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={
            reduced
              ? { opacity: 0 }
              : { opacity: 0, x: direction * -24, transition: { duration: 0.12 } }
          }
          transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {step === 0 && (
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
              <Field id="new-user-username" label="使用者名稱">
                <Input
                  id="new-user-username"
                  required
                  maxLength={32}
                  autoCapitalize="off"
                  autoComplete="off"
                  spellCheck={false}
                  aria-invalid={usernameProblem ? true : undefined}
                  aria-describedby="new-user-username-hint"
                  value={username}
                  onChange={(event) => setUsername(event.target.value.trim())}
                  className={`${settingsInput} font-mono`}
                />
                <p
                  id="new-user-username-hint"
                  className={cn(
                    "text-[13px]",
                    usernameProblem ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {usernameProblem || "用來登入與辨識；英文字母開頭，3–32 個字元。"}
                </p>
              </Field>
              <Field id="new-user-email" label="Email">
                <Input
                  id="new-user-email"
                  required
                  type="email"
                  inputMode="email"
                  autoComplete="off"
                  maxLength={254}
                  aria-invalid={emailProblem ? true : undefined}
                  aria-describedby="new-user-email-hint"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  className={settingsInput}
                />
                <p
                  id="new-user-email-hint"
                  className={cn(
                    "text-[13px]",
                    emailProblem ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {emailProblem || "啟用通知與登入驗證碼會寄到這裡。"}
                </p>
              </Field>
            </div>
          )}
          {step === 1 && (
            <RoleChips label="角色" roles={roleChoices} value={roles} onChange={setRoles} />
          )}
          {step === 2 && <NasChoiceList value={nasTier} onChange={setNasTier} />}
          {step === 3 && (
            <dl className={rowsClass}>
              {(
                [
                  ["顯示名稱", displayName.trim(), 0],
                  ["使用者名稱", `@${username}`, 0],
                  ["Email", email.trim(), 0],
                  ["角色", roleText(roles), 1],
                  ["NAS 存取", nasLabel(nasTier === "NONE" ? null : nasTier), 2],
                ] as const
              ).map(([name, value, at]) => (
                <div
                  key={name}
                  className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-3 text-sm"
                >
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="font-medium break-words">{value}</dd>
                  <dd>
                    <button
                      type="button"
                      onClick={() => moveTo(at)}
                      className="rounded-full px-2 py-1 text-[13px] text-link hover:underline"
                      aria-label={`修改${name}`}
                    >
                      修改
                    </button>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </m.div>
      </AnimatePresence>
      <SaveBar
        label={step < newUserSteps.length - 1 ? "下一步" : "建立帳號"}
        busy={busy}
        disabled={blocked}
        error={error}
      />
    </form>
  );
}
