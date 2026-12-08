import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Row } from "@ncku-hsulab/ui/list";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import { UserX } from "lucide-react";
import { bytesText } from "@/features/operations/status/model";
import type { LocalAccount } from "../api/types";
import { personName, type MachineProps } from "./machine-screen";
import type { Effective } from "./reductions";
import { sshPeople, type AccountPresence, type SshPerson } from "./ssh-people";

/** One word for whether a local account is on the machine (DESIGN.md §6: quiet when it is). */
export const presenceWord: Record<AccountPresence, string> = {
  found: "已找到",
  missing: "找不到",
  unreported: "未回報",
};

/**
 * The people who may log in with a HsuLab certificate (2026-12-09 redesign). Every row has the
 * same two lines: the username (with 擁有者), then one sentence saying how they get in (「以同名帳號
 * 登入」, 「以 lab 登入」, 「還沒有本機帳號」). Only a state that needs attention gets a pill on the
 * right (找不到 / 不能登入 in amber, 自動建立 and 未回報 neutral); a working login has none. Accounts
 * hsulabd created for someone who lost access come last, greyed, with a person-off icon instead of
 * an avatar and the home size in their sentence; tapping one asks for removal.
 */
export function PersonRows({
  machine,
  access,
  effective,
  created,
  orphans = [],
  onOpen,
  onRemoveOrphan,
}: Pick<MachineProps, "machine" | "access"> & {
  effective: Effective;
  created: readonly LocalAccount[];
  orphans?: readonly LocalAccount[];
  onOpen: (person: SshPerson) => void;
  onRemoveOrphan?: (account: LocalAccount) => void;
}) {
  // Stable: people with access first, then the rest, in the order sshPeople gives them.
  const people = [...sshPeople(machine, effective)].sort(
    (a, b) => Number(b.accounts.length > 0) - Number(a.accounts.length > 0),
  );
  const removable = Boolean(access.can("sign") && onRemoveOrphan);

  return (
    <>
      {people.map((person) => {
        const who = personName(machine, { type: "user", id: person.userId });
        const name = person.username || who;
        const [account] = person.accounts;
        const createdHere = Boolean(
          account &&
          created.some(
            (item) => item.username === account && item.createdForUserId === person.userId,
          ),
        );
        const state = personState(person.presence, account, createdHere);
        // hsulabd measures the homes of accounts it created; others have no size to show.
        const home = account ? created.find((item) => item.username === account)?.homeBytes : null;
        return (
          <Row
            key={person.userId}
            leading={<InitialAvatar name={who} className="size-9 text-[14px]" />}
            label={name}
            badges={person.owner ? <RoleChip>擁有者</RoleChip> : undefined}
            detail={
              <HowTheyLogIn
                account={account}
                sameName={account === name}
                state={state}
                homeBytes={home ?? null}
              />
            }
            trailing={state.pill ? <StatusBadge label={state.pill} tone={state.tone} /> : undefined}
            onClick={access.can("sign") || account ? () => onOpen(person) : undefined}
            chevron={Boolean(access.can("sign") || account)}
          />
        );
      })}
      {orphans.map((account) => (
        <Row
          key={`orphan:${account.username}`}
          tone="muted"
          leading={
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-dashed border-border text-muted-foreground">
              <UserX aria-hidden className="size-4" />
            </span>
          }
          label={account.username}
          detail={
            account.homeBytes !== null
              ? `已無存取權 · 家目錄 ${bytesText(account.homeBytes)}`
              : "已無存取權"
          }
          onClick={removable ? () => onRemoveOrphan?.(account) : undefined}
          chevron={removable}
        />
      ))}
    </>
  );
}

export type State = { pill?: string; tone: "warn" | "neutral" };

/** Only what needs attention gets a pill; a working login has none (DESIGN.md §6). */
export function personState(
  presence: AccountPresence | null,
  account: string | undefined,
  createdHere: boolean,
): State {
  if (!account) return { pill: "不能登入", tone: "warn" };
  if (presence === "missing") return { pill: "找不到", tone: "warn" };
  if (createdHere) return { pill: "自動建立", tone: "neutral" };
  if (presence === "unreported") return { pill: "未回報", tone: "neutral" };
  return { tone: "neutral" };
}

/** The second line: how this person gets in, as a sentence. */
export function HowTheyLogIn({
  account,
  sameName,
  state,
  homeBytes,
}: {
  account: string | undefined;
  sameName: boolean;
  state: State;
  homeBytes: number | null;
}) {
  if (!account) return <>還沒有本機帳號</>;
  const missing = state.pill === "找不到";
  return (
    <span className={cn(missing && "text-warning")}>
      {sameName ? (
        "以同名帳號登入"
      ) : (
        <>
          以 <span className="font-mono">{account}</span> 登入
        </>
      )}
      {missing && "，但機器上沒有這個帳號"}
      {!missing && homeBytes !== null && (
        <span className="text-muted-foreground/80"> · 家目錄 {bytesText(homeBytes)}</span>
      )}
    </span>
  );
}

function RoleChip({ children }: { children: string }) {
  return (
    <span className="rounded-full bg-muted px-2 py-0.5 text-[12px] font-medium text-muted-foreground">
      {children}
    </span>
  );
}
