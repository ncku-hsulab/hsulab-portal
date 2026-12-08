import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Row } from "@ncku-hsulab/ui/list";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { ValueText } from "@ncku-hsulab/ui/value-text";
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
 * The people who may log in with a HsuLab certificate, one row each, written as the mapping:
 * `username → local account` (just the username when the account has the same name). One state
 * word on the right, in the same place on every row. People with access come first, then people
 * without, then the accounts hsulabd created for someone who no longer has access (greyed; tapping
 * one asks for removal). Tapping a person opens their page (登入設定).
 */
export function PersonRows({
  machine,
  role,
  effective,
  created,
  orphans = [],
  onOpen,
  onRemoveOrphan,
}: Pick<MachineProps, "machine" | "role"> & {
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
  const removable = Boolean(role.sign && onRemoveOrphan);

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
        return (
          <Row
            key={person.userId}
            leading={<InitialAvatar name={who} className="size-8 text-[13px]" />}
            label={<span className="font-mono text-[14px]">{name}</span>}
            badges={
              person.owner ? (
                <span className="text-[13px] text-muted-foreground">擁有者</span>
              ) : undefined
            }
            value={
              account && account !== name ? (
                <span className="font-mono text-[14px]">→ {account}</span>
              ) : undefined
            }
            trailing={
              <PersonState presence={person.presence} account={account} createdHere={createdHere} />
            }
            onClick={role.sign || account ? () => onOpen(person) : undefined}
            chevron={Boolean(role.sign || account)}
          />
        );
      })}
      {orphans.map((account) => (
        <Row
          key={`orphan:${account.username}`}
          tone="muted"
          leading={
            <InitialAvatar
              name={account.createdFor ?? account.username}
              className="size-8 text-[13px]"
            />
          }
          label={
            <ValueText truncate="middle" mono>
              {account.username}
            </ValueText>
          }
          value={account.homeBytes !== null ? bytesText(account.homeBytes) : undefined}
          trailing={<StateWord text="已無存取權" />}
          onClick={removable ? () => onRemoveOrphan?.(account) : undefined}
          chevron={removable}
        />
      ))}
    </>
  );
}

/** 「本機 lin」: the machine's account, labelled as such so it never reads as the HsuLab one. */
function LocalAccount({ names }: { names: string[] }) {
  return (
    <>
      <span className="text-muted-foreground/80">本機 </span>
      <span className="font-mono text-[14px] text-foreground">{names.join("、")}</span>
    </>
  );
}

/**
 * The state of a person's login, in the same fixed slot on every row: 不能登入 (no account yet),
 * 找不到 (hsulabd did not find the account) in the warning colour; 自動建立 or 未回報 quietly;
 * nothing when all is well.
 */
function PersonState({
  presence,
  account,
  createdHere,
}: {
  presence: AccountPresence | null;
  account: string | undefined;
  createdHere: boolean;
}) {
  if (!account) return <StateWord text="不能登入" warn />;
  if (presence === "missing") return <StateWord text="找不到" warn />;
  if (createdHere) return <StateWord text="自動建立" />;
  if (presence === "unreported") return <StateWord text="未回報" />;
  return <StateWord />;
}

/** A state word in its fixed-width slot, so every row's words line up at the right edge. */
function StateWord({ text, warn }: { text?: string; warn?: boolean }) {
  return (
    <span
      className={cn(
        "w-20 shrink-0 text-right text-[13px]",
        warn ? "text-warning" : "text-muted-foreground",
      )}
    >
      {text}
    </span>
  );
}
