import { Search } from "lucide-react";
import { AnimatePresence, m, useReducedMotion } from "motion/react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { InitialAvatar } from "@/components/initial-avatar";
import { InfoTip } from "@/components/info-tip";
import { ChoiceList, SaveBar } from "@/components/settings-page";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { rowsClass } from "@/components/rows";
import { scrollContentTo } from "@/lib/scroll-root";
import { cn } from "@/lib/utils";
import {
  createMailbox,
  type MailboxAdminOverview,
  type MemberGrant,
  type RoleGrant,
} from "../client";
import type { View } from "../lib/views";
import { grantSummary, GrantsEditor } from "./grants";
import { kindMeta, mailboxError } from "./mailbox-views";

const steps = [
  { title: "類型", info: null },
  { title: "地址與名稱", info: null },
  {
    title: "誰可以使用",
    info: "可讀：看信、標記已讀與星號。可管理：再加上移到垃圾桶、還原與永久刪除。",
  },
  { title: "確認", info: "建立後立即生效，寄到這個地址的信會直接進這個信箱。" },
] as const;

/** The step whose fields a server refusal is about. */
const stepOf: Record<string, number> = {
  mailbox_exists: 1,
  access_required: 2,
  invalid_members: 2,
  invalid_owner: 2,
  owner_required: 2,
  unknown_role: 2,
};

function OwnerPicker({
  data,
  value,
  onChange,
}: {
  data: MailboxAdminOverview;
  value: string | null;
  onChange: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const people = data.people.filter(
    (person) =>
      person.status !== "DISABLED" &&
      (!needle || `${person.displayName} ${person.username}`.toLowerCase().includes(needle)),
  );
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card">
      <label className="flex min-h-14 items-center gap-3 border-b border-border px-4">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <span className="sr-only">搜尋擁有者</span>
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="搜尋帳號…"
          autoCapitalize="off"
          spellCheck={false}
          className="h-12 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground"
        />
      </label>
      <div
        role="radiogroup"
        aria-label="擁有者"
        className="max-h-80 divide-y divide-border overflow-y-auto"
      >
        {people.map((person) => (
          <label
            key={person.id}
            className={cn(
              "flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2 transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring/40",
              value === person.id ? "bg-accent text-accent-foreground" : "hover:bg-muted",
            )}
          >
            <input
              type="radio"
              name="mailbox-owner"
              checked={value === person.id}
              onChange={() => onChange(person.id)}
              className="sr-only"
            />
            <InitialAvatar name={person.displayName} className="size-8 text-xs" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{person.displayName}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {person.username}
              </span>
            </span>
          </label>
        ))}
        {people.length === 0 && (
          <p className="px-4 py-3 text-sm text-muted-foreground">找不到符合的帳號</p>
        )}
      </div>
    </div>
  );
}

/** A mailbox in four short steps, then its own page. */
export function NewMailboxView({
  data,
  replace,
  reload,
}: {
  data: MailboxAdminOverview;
  replace: (view: View) => void;
  reload: () => void;
}) {
  const reduced = useReducedMotion();
  const has = (key: string) => data.roles.some((role) => role.key === key);
  const [kind, setKind] = useState<"shared" | "personal">("shared");
  const [local, setLocal] = useState("");
  const [label, setLabel] = useState("");
  const [ownerId, setOwnerId] = useState<string | null>(null);
  const [roles, setRoles] = useState<RoleGrant[]>([
    ...(has("member") ? [{ key: "member", canManage: false }] : []),
    ...(has("admin") ? [{ key: "admin", canManage: true }] : []),
  ]);
  const [members, setMembers] = useState<MemberGrant[]>([]);
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const address = `${local}@${data.domain}`;
  const moveTo = (next: number) => {
    setDirection(next > step ? 1 : -1);
    setStep(next);
    setError("");
    scrollContentTo(0);
  };
  const stepProblem =
    step === 1 && (!local || !label.trim())
      ? "missing"
      : step === 2 && kind === "personal" && !ownerId
        ? "missing"
        : null;

  async function create() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const box = await createMailbox({
        label: label.trim(),
        address,
        kind,
        ...(kind === "personal"
          ? { ownerId: ownerId!, members: [], roles: [] }
          : { members, roles }),
      });
      toast.success("已建立，立即生效");
      reload();
      replace({ name: "mailbox", id: box.id, tab: "overview" });
    } catch (failure) {
      const target = failure instanceof ApiError && failure.code ? stepOf[failure.code] : undefined;
      if (target !== undefined) moveTo(target);
      setError(mailboxError(failure, "暫時無法建立信箱。"));
    } finally {
      setBusy(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (step < steps.length - 1) moveTo(step + 1);
    else void create();
  }

  const owner = data.people.find((person) => person.id === ownerId);
  const current = steps[step]!;
  return (
    <form onSubmit={submit}>
      <ol aria-label="步驟" className="mb-6 grid grid-cols-4 gap-1.5">
        {steps.map((item, index) => (
          <li key={item.title} aria-current={index === step ? "step" : undefined}>
            <button
              type="button"
              disabled={index > step}
              onClick={() => moveTo(index)}
              className="block w-full text-left disabled:cursor-default"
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
      <h2 className="mb-5 text-lg font-semibold tracking-tight">
        {current.title}
        {current.info && (
          <InfoTip label={current.title} className="ml-1.5 -translate-y-0.5">
            {current.info}
          </InfoTip>
        )}
      </h2>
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
            <ChoiceList
              name="mailbox-kind"
              value={kind}
              onChange={setKind}
              options={[
                {
                  value: "shared",
                  label: "共用",
                  hint: "依角色或成員授權",
                  icon: kindMeta.shared.icon,
                },
                {
                  value: "personal",
                  label: "個人",
                  hint: "只屬於一個人",
                  icon: kindMeta.personal.icon,
                },
              ]}
            />
          )}
          {step === 1 && (
            <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
              <div className="grid gap-2">
                <Label htmlFor="mailbox-address" className="text-[13px] text-muted-foreground">
                  地址
                </Label>
                <div className="flex h-12 items-center rounded-xl border border-input bg-card pr-3 focus-within:ring-2 focus-within:ring-ring/40">
                  <input
                    id="mailbox-address"
                    value={local}
                    onChange={(event) =>
                      setLocal(event.target.value.toLowerCase().replace(/[^a-z0-9._+-]/g, ""))
                    }
                    required
                    maxLength={64}
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    placeholder="office"
                    className="h-full min-w-0 flex-1 bg-transparent pl-3 font-mono text-[15px] outline-none"
                  />
                  <span className="max-w-[55%] truncate font-mono text-sm text-muted-foreground">
                    @{data.domain}
                  </span>
                </div>
              </div>
              <div className="grid gap-2">
                <Label htmlFor="mailbox-name" className="text-[13px] text-muted-foreground">
                  名稱
                </Label>
                <Input
                  id="mailbox-name"
                  value={label}
                  onChange={(event) => setLabel(event.target.value)}
                  required
                  maxLength={80}
                  placeholder={kind === "shared" ? "例如：實驗室公用" : "例如：王小明"}
                  className="h-12 rounded-xl bg-card text-[15px]"
                />
              </div>
            </div>
          )}
          {step === 2 &&
            (kind === "personal" ? (
              <OwnerPicker data={data} value={ownerId} onChange={setOwnerId} />
            ) : (
              <GrantsEditor
                data={data}
                roles={roles}
                members={members}
                onRoles={setRoles}
                onMembers={setMembers}
              />
            ))}
          {step === 3 && (
            <dl className={rowsClass}>
              {(
                [
                  ["類型", kindMeta[kind].label],
                  ["地址", address],
                  ["名稱", label.trim()],
                  [
                    "誰可以使用",
                    kind === "personal"
                      ? (owner?.displayName ?? "—")
                      : grantSummary({ roles, members }, data),
                  ],
                ] as const
              ).map(([name, value]) => (
                <div
                  key={name}
                  className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-3 px-4 py-3 text-sm"
                >
                  <dt className="text-muted-foreground">{name}</dt>
                  <dd className="font-medium break-words">{value}</dd>
                </div>
              ))}
            </dl>
          )}
        </m.div>
      </AnimatePresence>
      <SaveBar
        label={step < steps.length - 1 ? "下一步" : "建立信箱"}
        busy={busy}
        disabled={stepProblem !== null}
        error={error}
      />
    </form>
  );
}
