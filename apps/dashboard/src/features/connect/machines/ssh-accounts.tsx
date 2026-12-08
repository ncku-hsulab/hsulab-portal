import { useState } from "react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, FieldRow, Row, Section, ValueRow, insetControl } from "@ncku-hsulab/ui/list";
import { DocLink } from "@/features/docs/doc-link";
import { listLocalAccounts } from "../api/client";
import type { MachineDetail } from "../api/types";
import { ago, isAccountName } from "../lib/format";
import { useConnect } from "../lib/query";
import { personName, type MachineProps } from "./machine-screen";
import type { usePolicySigner } from "./policy-signer";
import { granteeAccount, type Effective, type useReductions } from "./reductions";
import { accountChoices, sshPeople, type AccountPresence, type SshPerson } from "./ssh-people";

/** Not a POSIX account name, so it never collides with one. */
const OTHER = "*other";

/** One word for whether a local account is on the machine (DESIGN.md §6: quiet when it is). */
export const presenceWord: Record<AccountPresence, string> = {
  found: "已找到",
  missing: "找不到",
  unreported: "未回報",
};

/** What a presence word means, behind its ⓘ. */
const presenceInfo = (presence: AccountPresence, account: string) =>
  presence === "missing"
    ? `機器回報沒有本機帳號 ${account}，用它登入會失敗。在機器上建立這個帳號，或改用其他本機帳號。`
    : presence === "unreported"
      ? "這台機器還沒回報有哪些本機帳號：可能離線，或 hsulabd 版本較舊。"
      : undefined;

/**
 * 本機登入帳號: each person who may log in with a HsuLab certificate → the local account on this
 * machine they log in as, and whether the machine has it. Setting or changing one widens access,
 * so it is signed; removing one is a reduction and applies at once (2026-12-06). A row never
 * says "same name" without naming both sides: the HsuLab account and the local one (2026-12-07).
 */
export function SshAccounts({
  machine,
  role,
  effective,
  signer,
  reducer,
}: Pick<MachineProps, "machine" | "role"> & {
  effective: Effective;
  signer: ReturnType<typeof usePolicySigner>;
  reducer: ReturnType<typeof useReductions>;
}) {
  const linux = /linux|ubuntu|debian|fedora|rocky|arch/i.test(machine.os ?? "");
  // Only accounts hsulabd created are known; other local accounts are not reported.
  const [created] = useConnect(
    ["local-accounts", machine.id],
    (signal) => listLocalAccounts(machine.id, signal),
    { enabled: linux },
  );
  const known = new Set(
    (created.status === "ready" ? created.value : []).map((account) => account.username),
  );
  const people = sshPeople(machine, effective);
  const [editing, setEditing] = useState<SshPerson | null>(null);

  return (
    <>
      <Section
        caption="本機登入帳號"
        info={
          <>
            用 hsulab ssh 登入時，每個人以右邊的本機帳號進入這台機器。找不到：機器上沒有這個帳號；
            未回報：機器還沒回報（離線或 hsulabd 較舊）。新增或更換要簽署，移除立即生效。{" "}
            <DocLink topic="connect-machines" section="ssh-accounts" variant="info" />
          </>
        }
      >
        {people.map((person) => {
          const who = personName(machine, { type: "user", id: person.userId });
          const [account] = person.accounts;
          const opens = Boolean(role.sign || account);
          return (
            <Row
              key={person.userId}
              leading={<InitialAvatar name={who} className="size-8 text-[13px]" />}
              label={who}
              badges={
                person.owner ? (
                  <span className="text-[13px] text-muted-foreground">擁有者</span>
                ) : undefined
              }
              detail={
                account === "root"
                  ? "可以完全控制這台機器"
                  : person.system
                    ? `本機 ${person.system} 是系統帳號`
                    : undefined
              }
              value={account ? <LocalAccount names={person.accounts} /> : "不能登入"}
              tone={account ? "default" : "muted"}
              trailing={<PresenceWord presence={person.presence} />}
              onClick={opens ? () => setEditing(person) : undefined}
              chevron={opens}
            />
          );
        })}
      </Section>
      <AccountSheet
        key={editing?.userId ?? ""}
        machine={machine}
        person={editing}
        who={editing ? personName(machine, { type: "user", id: editing.userId }) : ""}
        known={[...known]}
        canSign={Boolean(role.sign)}
        onClose={() => setEditing(null)}
        onSign={(person, who, account) => {
          setEditing(null);
          signer.sign(`${who} 以本機帳號 ${account} 登入`, {
            kind: "set-ssh-account",
            userId: person.userId,
            accounts: [account],
          });
        }}
        reducer={reducer}
      />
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

/** Nothing when the account is there; a short word otherwise (找不到 in the warning colour). */
function PresenceWord({ presence }: { presence: AccountPresence | null }) {
  if (!presence || presence === "found") return null;
  return (
    <span
      className={
        presence === "missing"
          ? "shrink-0 text-[13px] text-warning"
          : "shrink-0 text-[13px] text-muted-foreground"
      }
    >
      {presenceWord[presence]}
    </span>
  );
}

function AccountSheet({
  machine,
  person,
  who,
  known,
  canSign,
  onClose,
  onSign,
  reducer,
}: {
  machine: MachineDetail;
  person: SshPerson | null;
  who: string;
  known: string[];
  canSign: boolean;
  onClose: () => void;
  onSign: (person: SshPerson, who: string, account: string) => void;
  reducer: ReturnType<typeof useReductions>;
}) {
  const current = person?.accounts[0] ?? "";
  // The same-name account, unless the machine keeps it as a system account.
  const same =
    person?.username && isAccountName(person.username) && person.username !== person.system
      ? person.username
      : "";
  // The same-name HsuLab account always comes first, even when the machine does not have it.
  const choices = accountChoices(machine, person, same, known);
  const options = choices.map((choice) => choice.name);
  const missingNames = new Set(choices.filter((choice) => choice.missing).map((c) => c.name));
  const [choice, setChoice] = useState(current || same || OTHER);
  const [typed, setTyped] = useState("");
  const account = choice === OTHER ? typed.trim() : choice;
  const valid = isAccountName(account);
  const unchanged = person?.accounts.length === 1 && account === current;
  const reportedAt = machine.sshd?.reportedAt;

  return (
    <EditSheet
      open={person !== null}
      onOpenChange={(open) => !open && onClose()}
      title={who}
      submitLabel={canSign ? "簽署" : undefined}
      disabled={!valid || unchanged}
      onSubmit={() => person && onSign(person, who, account)}
    >
      {person && (
        <Section label="帳號">
          <ValueRow label="HsuLab 帳號" value={person.username || "—"} mono={!!person.username} />
          <ValueRow
            label="本機帳號"
            value={current ? person.accounts.join("、") : "無"}
            mono={!!current}
            tone={current ? "default" : "muted"}
            detail={
              current
                ? person.implicit
                  ? "預設：與 HsuLab 帳號同名"
                  : "另外指定"
                : person.system
                  ? `本機 ${person.system} 是系統帳號，不會自動使用`
                  : undefined
            }
          />
          {current && person.presence && (
            <ValueRow
              label="在這台機器上"
              info={presenceInfo(person.presence, current)}
              value={presenceWord[person.presence]}
              tone={person.presence === "missing" ? "warn" : "default"}
              detail={reportedAt ? `${ago(reportedAt)}回報` : undefined}
            />
          )}
        </Section>
      )}
      {canSign && (
        <Section caption={current ? "改用其他本機帳號" : "選擇本機帳號"}>
          <ChoiceRows
            name="ssh-account"
            value={choice}
            onChange={setChoice}
            options={[
              ...options.map((name) => ({
                value: name,
                label: name,
                hint:
                  name === same
                    ? missingNames.has(name)
                      ? `與 HsuLab 帳號同名 · ${presenceWord.missing}`
                      : "與 HsuLab 帳號同名"
                    : missingNames.has(name)
                      ? presenceWord.missing
                      : name === "root"
                        ? "可以完全控制這台機器"
                        : known.includes(name)
                          ? "HsuLab 建立的帳號"
                          : undefined,
              })),
              { value: OTHER, label: "其他帳號" },
            ]}
          />
          {choice === OTHER && (
            <FieldRow
              id="ssh-account-other"
              label="帳號"
              hint={typed && !valid ? "小寫英數字、_ 或 -，最多 32 字" : undefined}
            >
              <input
                id="ssh-account-other"
                className={insetControl}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                placeholder="例如 lab"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                autoFocus
              />
            </FieldRow>
          )}
        </Section>
      )}
      {person && person.accounts.length > 0 && (
        <Section footer="立即生效，進行中的連線會中斷。">
          {person.accounts.map((name) => {
            const target = granteeAccount(person.userId, name);
            return (
              <ActionRow
                key={name}
                destructive
                label={person.accounts.length > 1 ? `移除 ${name}` : "停用此人的 SSH 登入"}
                busy={reducer.busy("remove_grantee_account", target)}
                onClick={() =>
                  void reducer
                    .reduce(
                      "remove_grantee_account",
                      `${who} 不能再以本機帳號 ${name} 登入`,
                      target,
                    )
                    .then(onClose)
                }
              />
            );
          })}
        </Section>
      )}
    </EditSheet>
  );
}
