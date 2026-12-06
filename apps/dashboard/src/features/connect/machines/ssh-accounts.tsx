import { useState } from "react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, FieldRow, Row, Section, insetControl } from "@ncku-hsulab/ui/list";
import { DocLink } from "@/features/docs/doc-link";
import { listLocalAccounts } from "../api/client";
import { isAccountName } from "../lib/format";
import { useConnect } from "../lib/query";
import { personName, type MachineProps } from "./machine-screen";
import type { usePolicySigner } from "./policy-signer";
import { granteeAccount, type Effective, type useReductions } from "./reductions";
import { sshPeople, type SshPerson } from "./ssh-people";

/** Not a POSIX account name, so it never collides with one. */
const OTHER = "*other";

/**
 * 登入帳號: each person who may log in with a HsuLab certificate and the local account they get.
 * Setting or changing one widens access, so it is signed; removing one is a reduction and applies
 * at once (2026-12-06).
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
        caption="登入帳號"
        info={
          <>
            用 hsulab ssh
            登入時，每個人以這裡的本機帳號進入機器。新增或更換帳號要簽署，移除立即生效。{" "}
            <DocLink topic="connect-machines" section="ssh-accounts" variant="info" />
          </>
        }
        footer={
          people.some((person) => !person.accounts.length)
            ? "沒有帳號的人不能用 HsuLab 帳號登入。"
            : undefined
        }
      >
        {people.map((person) => {
          const who = personName(machine, { type: "user", id: person.userId });
          const root = person.accounts.includes("root");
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
              detail={accountDetail(person, known)}
              value={person.accounts.length ? person.accounts.join("、") : "沒有帳號"}
              tone={
                root || person.missing.length
                  ? "warn"
                  : person.accounts.length
                    ? "default"
                    : "muted"
              }
              onClick={role.sign || person.accounts.length ? () => setEditing(person) : undefined}
              chevron={role.sign || person.accounts.length > 0}
            />
          );
        })}
      </Section>
      <AccountSheet
        key={editing?.userId ?? ""}
        person={editing}
        who={editing ? personName(machine, { type: "user", id: editing.userId }) : ""}
        known={[...known]}
        canSign={Boolean(role.sign)}
        onClose={() => setEditing(null)}
        onSign={(person, who, account) => {
          setEditing(null);
          signer.sign(`${who} 以 ${account} 登入`, {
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

function accountDetail(person: SshPerson, known: Set<string>): string | undefined {
  const [account] = person.accounts;
  if (!account) return undefined;
  if (person.missing.length) return "本機沒有這個帳號";
  if (account === "root") return "可以完全控制這台機器";
  return (
    [person.implicit && "預設同名", known.has(account) && "HsuLab 建立的帳號"]
      .filter(Boolean)
      .join(" · ") || undefined
  );
}

function AccountSheet({
  person,
  who,
  known,
  canSign,
  onClose,
  onSign,
  reducer,
}: {
  person: SshPerson | null;
  who: string;
  known: string[];
  canSign: boolean;
  onClose: () => void;
  onSign: (person: SshPerson, who: string, account: string) => void;
  reducer: ReturnType<typeof useReductions>;
}) {
  const current = person?.accounts[0] ?? "";
  const same = person?.username && isAccountName(person.username) ? person.username : "";
  const options = [...new Set([same, ...(person?.accounts ?? []), ...known].filter(Boolean))];
  const [choice, setChoice] = useState(current || same || OTHER);
  const [typed, setTyped] = useState("");
  const account = choice === OTHER ? typed.trim() : choice;
  const valid = isAccountName(account);
  const unchanged = person?.accounts.length === 1 && account === current;

  return (
    <EditSheet
      open={person !== null}
      onOpenChange={(open) => !open && onClose()}
      title={who}
      description={canSign ? "選擇用 HsuLab 帳號登入時的本機帳號。" : undefined}
      submitLabel={canSign ? "簽署" : undefined}
      disabled={!valid || unchanged}
      onSubmit={() => person && onSign(person, who, account)}
    >
      {canSign && (
        <Section label="本機帳號">
          <ChoiceRows
            name="ssh-account"
            value={choice}
            onChange={setChoice}
            options={[
              ...options.map((name) => ({
                value: name,
                label: name,
                hint: person?.missing.includes(name)
                  ? "本機沒有這個帳號"
                  : name === "root"
                    ? "可以完全控制這台機器"
                    : name === same
                      ? "與 HsuLab 帳號同名"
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
                label={person.accounts.length > 1 ? `移除 ${name}` : "不能用 HsuLab 帳號登入"}
                busy={reducer.busy("remove_grantee_account", target)}
                onClick={() =>
                  void reducer
                    .reduce("remove_grantee_account", `${who} 不能再用 ${name} 登入`, target)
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
