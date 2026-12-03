import { Check, Search } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { InitialAvatar } from "@/components/initial-avatar";
import { ChoiceRows } from "@/components/choice-rows";
import { FieldRow, InsetGroup, insetControl, Row } from "@/components/inset-group";
import { SaveBar } from "@/components/settings-page";
import { StepHeading, StepList } from "@/components/step-list";
import { Input } from "@/components/ui/input";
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
    <InsetGroup caption="擁有者">
      <li className={pickerRow}>
        <span className="grid size-8 shrink-0 place-items-center rounded-[9px] bg-muted text-muted-foreground">
          <Search className="size-[18px]" aria-hidden />
        </span>
        <span className={pickerBody}>
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="搜尋擁有者"
            placeholder="搜尋帳號…"
            autoCapitalize="off"
            spellCheck={false}
            className="h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground/70"
          />
        </span>
      </li>
      {people.map((person) => (
        <li key={person.id}>
          <label
            className={cn(
              pickerRow,
              "cursor-pointer transition-colors hover:bg-muted/50 has-focus-visible:bg-muted/70",
            )}
          >
            <input
              type="radio"
              name="mailbox-owner"
              checked={value === person.id}
              onChange={() => onChange(person.id)}
              className="sr-only"
            />
            <InitialAvatar name={person.displayName} className="size-8 shrink-0 text-xs" />
            <span className={pickerBody}>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[15px]">{person.displayName}</span>
                <span className="block truncate text-[13px] text-muted-foreground">
                  @{person.username}
                </span>
              </span>
              <Check
                className={cn("size-5 shrink-0 text-link", value !== person.id && "invisible")}
                aria-hidden
                strokeWidth={2.5}
              />
            </span>
          </label>
        </li>
      ))}
      {people.length === 0 && <Row label="找不到符合的帳號" disabled />}
    </InsetGroup>
  );
}

const pickerRow = "flex w-full items-center gap-3 pr-4 pl-4";
const pickerBody =
  "flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2 [li+li_&]:border-t [li+li_&]:border-border/80";

/** A value to check before creating: the label left, the whole value right, wrapping if long. */
function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <li className="pl-4">
      <div className="flex min-h-12 items-start gap-3 py-3 pr-4 [li+li_&]:border-t [li+li_&]:border-border/80">
        <span className="w-[6.5rem] shrink-0 text-[15px] sm:w-32">{label}</span>
        <span className="min-w-0 flex-1 text-right text-[15px] break-words text-muted-foreground">
          {value}
        </span>
      </div>
    </li>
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
      <StepList
        steps={steps.map((item) => item.title)}
        current={step}
        onSelect={(index) => moveTo(index)}
      />
      <StepHeading title={current.title} info={current.info} />
      {/* Steps only enter (docs/UI-PATTERNS.md §5): a fast 下一步 never leaves a blank. */}
      <m.div
        key={step}
        initial={reduced ? false : { opacity: 0, x: direction * 24 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      >
        {step === 0 && (
          <ChoiceRows
            name="mailbox-kind"
            label="類型"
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
          <InsetGroup label="地址與名稱">
            <FieldRow id="mailbox-address" label="地址">
              {/* The domain follows the typed name; a tap anywhere on the row focuses the field. */}
              <label htmlFor="mailbox-address" className="flex cursor-text items-center">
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
                  className={cn(
                    insetControl,
                    "w-auto max-w-[65%] min-w-[6ch] flex-none font-mono text-[14px] field-sizing-content md:text-[14px]",
                  )}
                />
                <span className="min-w-0 truncate font-mono text-[14px] text-muted-foreground">
                  @{data.domain}
                </span>
              </label>
            </FieldRow>
            <FieldRow id="mailbox-name" label="名稱">
              <Input
                id="mailbox-name"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
                required
                maxLength={80}
                placeholder={kind === "shared" ? "例如：實驗室公用" : "例如：王小明"}
                className={insetControl}
              />
            </FieldRow>
          </InsetGroup>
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
          <InsetGroup label="確認">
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
              <ReviewRow key={name} label={name} value={value} />
            ))}
          </InsetGroup>
        )}
      </m.div>
      <SaveBar
        label={step < steps.length - 1 ? "下一步" : "建立信箱"}
        busy={busy}
        disabled={stepProblem !== null}
        error={error}
      />
    </form>
  );
}
