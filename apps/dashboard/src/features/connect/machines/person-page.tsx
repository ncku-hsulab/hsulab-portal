import { useState } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { ActionRow, FieldRow, Row, Section, ValueRow, insetControl } from "@ncku-hsulab/ui/list";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { isAccountName } from "../lib/format";
import { useLocalAccounts } from "./accounts";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, granteeAccount, useReductions } from "./reductions";
import { presenceWord } from "./ssh-accounts";
import { accountChoices, localAccountExists, sshPeople } from "./ssh-people";

/** Not a POSIX account name, so it never collides with one. */
const OTHER = "*other";
/** Groups that let an account become root with sudo (Debian/Ubuntu and RHEL families). */
const ROOT_GROUPS = ["sudo", "wheel", "admin"];

/**
 * 登入設定 for one person (a page under 可登入的人). The mental model: each person logs in as one
 * local account. By default it is their same-name account; the owner can point them at another
 * one. The UI reflects the rules the server enforces (reserved names, which accounts exist); it
 * never removes anything silently. Changing the account widens access, so it is signed.
 */
export function PersonPage({ machine, role, nav, userId }: MachineProps & { userId: string }) {
  const effective = effectivePolicy(machine);
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const [created] = useLocalAccounts(machine);
  const createdList = created.status === "ready" ? created.value : [];
  const known = [...new Set(createdList.map((account) => account.username))];
  const person = sshPeople(machine, effective).find((item) => item.userId === userId);
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const canSign = Boolean(role.sign);

  if (!person)
    return (
      <>
        <MachineHeader title="登入設定" />
        <Section>
          <ValueRow label="找不到這個人" tone="muted" />
        </Section>
      </>
    );

  const who = personName(machine, { type: "user", id: person.userId });
  // The same-name account, unless the machine keeps that name as a system account.
  const same =
    person.username && isAccountName(person.username) && person.username !== person.system
      ? person.username
      : "";
  const current = person.accounts[0] ?? "";
  const choices = accountChoices(machine, person, same, known);
  const missingNames = new Set(choices.filter((choice) => choice.missing).map((c) => c.name));
  const selected = picked ?? (current || same || OTHER);
  const account = selected === OTHER ? typed.trim() : selected;
  const valid = isAccountName(account);
  const changed = valid && account !== current;
  const chosenGroups = createdList.find((item) => item.username === account)?.groups ?? [];
  const rootish = account === "root" || chosenGroups.some((group) => ROOT_GROUPS.includes(group));
  const autoCreate = effective.sharedServer;
  const sameMissing = same !== "" && missingNames.has(same);
  const selectedMissing = valid && missingNames.has(account);

  const summary = current
    ? `以 ${current} 登入 · ${person.presence ? presenceWord[person.presence] : "已找到"}`
    : "不能登入 · 還沒有登入帳號";

  return (
    <>
      <MachineHeader title={who} />
      <p className="px-4 pb-4 text-[15px] text-foreground">{summary}</p>

      {canSign ? (
        <Section
          caption="登入為"
          footer={
            same && selected === same
              ? "預設：與 HsuLab 帳號同名的帳號。"
              : "每人只能以一個本機帳號登入。"
          }
        >
          <div id="person-choice">
            <ChoiceRows
              name="person-account"
              value={selected}
              onChange={(value) => setPicked(value)}
              options={[
                ...choices.map((choice) => ({
                  value: choice.name,
                  label: choice.name === same ? `與 HsuLab 帳號同名（${same}）` : choice.name,
                  hint: choice.missing
                    ? presenceWord.missing
                    : choice.name === "root"
                      ? "root 能控制整台機器"
                      : choice.name === same
                        ? localAccountExists(machine, choice.name) === null
                          ? "同名 · 未回報"
                          : "同名"
                        : undefined,
                })),
                { value: OTHER, label: "其他帳號…" },
              ]}
            />
            {selected === OTHER && (
              <FieldRow
                id="person-account-other"
                label="帳號"
                hint={typed && !valid ? "小寫英數字、_ 或 -，最多 32 字" : undefined}
              >
                <input
                  id="person-account-other"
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
          </div>
        </Section>
      ) : (
        <Section
          caption="登入為"
          footer={`這是 ${who} 的登入設定。要更改請找擁有者${machine.ownerName ? `（${machine.ownerName}）` : ""}或簽署者。`}
        >
          <ValueRow
            label="本機帳號"
            value={current || "無"}
            mono={Boolean(current)}
            tone={current ? "default" : "muted"}
          />
        </Section>
      )}

      {canSign && selectedMissing && (
        <Section>
          {autoCreate && selected === same ? (
            <ValueRow
              label="第一次登入時建立"
              detail="第一次登入時會請他在瀏覽器確認建立，2 分鐘內完成。"
              tone="muted"
            />
          ) : (
            <Row
              label="找不到 · 無法登入"
              detail={
                selected === same && !autoCreate
                  ? "自動建立帳號關閉，這台機器上沒有這個帳號。"
                  : "這台機器上沒有這個帳號，請在機器上建立，或改用其他帳號。"
              }
              tone="warn"
              trailing={
                <span className="flex shrink-0 flex-col items-end gap-1">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 rounded-full px-2 text-[13px] text-link"
                    onClick={() =>
                      document.getElementById("person-choice")?.scrollIntoView({ block: "center" })
                    }
                  >
                    改用其他帳號
                  </Button>
                  {/* Only the same-name account is created by auto-create; the switch lives on SSH. */}
                  {!autoCreate && selected === same && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-7 rounded-full px-2 text-[13px] text-link"
                      onClick={() =>
                        nav.go({ name: "machine", machine: machine.name, page: "ssh" })
                      }
                    >
                      開啟自動建立帳號
                    </Button>
                  )}
                </span>
              }
            />
          )}
        </Section>
      )}
      {sameMissing && selected !== same && !autoCreate && (
        <Section>
          <ValueRow label="同名帳號找不到" detail="自動建立帳號關閉。" tone="muted" />
        </Section>
      )}

      {canSign && changed && (
        <>
          {rootish && (
            <Notice tone="warning" className="mx-4 mt-4">
              {account === "root"
                ? "root 能控制整台機器。"
                : `${account} 在 sudo 群組，能取得 root 權限。`}
            </Notice>
          )}
          <p className="px-4 pt-4 text-[15px] text-foreground">{`${who} 之後以 ${account} 登入`}</p>
          <div className="px-4 pt-4">
            <Button
              className="h-10 w-full rounded-full"
              onClick={() =>
                signer.sign(`${who} 以本機帳號 ${account} 登入`, {
                  kind: "set-ssh-account",
                  userId: person.userId,
                  accounts: [account],
                })
              }
            >
              簽署變更
            </Button>
          </div>
        </>
      )}

      {canSign && person.accounts.length > 0 && (
        <Section caption="停用" footer="立即生效，進行中的連線會中斷。">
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
                    .then(() => nav.go({ name: "machine", machine: machine.name, page: "people" }))
                }
              />
            );
          })}
        </Section>
      )}
      {signer.sheet}
    </>
  );
}
