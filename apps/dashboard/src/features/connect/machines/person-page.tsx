import { useState } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import { ActionRow, FieldRow, Row, Section, ValueRow, insetControl } from "@ncku-hsulab/ui/list";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { grantWords, isAccountName, left } from "../lib/format";
import { RowAvatar } from "./access";
import {
  endWords,
  IDLE_DAYS,
  isShared,
  mayHaveLapsed,
  missingWords,
  whoName,
  type AccessRow,
} from "./access-model";
import { autoCreateOn, isLinux, useLocalAccounts } from "./accounts";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { canSignMesh } from "./mesh-read";
import { portText } from "./mesh-rules";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, granteeAccount, useReductions } from "./reductions";
import { loginEdit } from "./share";
import { personState } from "./ssh-accounts";
import { accountChoices, localAccountExists, sshPeople, type SshPerson } from "./ssh-people";
import { useAccessEdit, useAccessRows, useSharing } from "./use-sharing";

/** Not a POSIX account name, so it never collides with one. */
const OTHER = "*other";
/** Groups that let an account become root with sudo (Debian/Ubuntu and RHEL families). */
const ROOT_GROUPS = ["sudo", "wheel", "admin"];

/**
 * One person or role on this machine, opened from 分享 and from 可登入的人: what they may use, how
 * they log in, until when, and the one 停止分享 that ends all of it.
 */
export function PersonPage(props: MachineProps & { id: string }) {
  const { machine, access, nav, id } = props;
  const shares = useAccessRows(machine);
  const { rows, loading } = shares;
  const sharing = useSharing(machine, shares);
  const row = rows.find((item) => item.who.id === id);
  const person = sshPeople(machine, effectivePolicy(machine)).find((item) => item.userId === id);
  const signs = access.can("sign") && canSignMesh(machine);
  if (!row && !person)
    return (
      <>
        <MachineHeader title="使用權限" />
        <Section>
          <ValueRow label={loading ? "讀取中…" : "找不到這個人"} tone="muted" />
        </Section>
      </>
    );
  return (
    <>
      <MachineHeader title={row ? whoName(row) : personName(machine, { type: "user", id })} />
      <PersonHeader machine={machine} row={row} person={person} />
      {row && (
        <ShareDetails
          machine={machine}
          row={row}
          onEdit={signs ? () => sharing.open({ row }) : undefined}
          onFinish={signs ? () => sharing.finish(row) : undefined}
          onRenew={signs ? () => sharing.renew(row) : undefined}
        />
      )}
      {person && <LoginSettings {...props} person={person} />}
      {row && access.can("reduce") && (
        <Section label="停止分享">
          <ActionRow
            destructive
            label="停止分享"
            onClick={() =>
              sharing.stop(row, () =>
                nav.replace({ name: "machine", machine: machine.name, page: "access" }),
              )
            }
          />
        </Section>
      )}
      {sharing.element}
    </>
  );
}

function PersonHeader({
  machine,
  row,
  person,
}: {
  machine: MachineProps["machine"];
  row: AccessRow | undefined;
  person: SshPerson | undefined;
}) {
  const name = row ? whoName(row) : personName(machine, { type: "user", id: person!.userId });
  const username = person?.username || row?.username;
  const state = person && personState(person.presence, person.accounts[0], false);
  return (
    <Section>
      <Row
        leading={
          row ? (
            <RowAvatar row={row} large />
          ) : (
            <InitialAvatar name={name} className="size-10 text-[15px]" />
          )
        }
        label={name}
        badges={
          person?.owner ? (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[12px] font-medium text-muted-foreground">
              擁有者
            </span>
          ) : undefined
        }
        detail={username ? `@${username}` : undefined}
        trailing={state?.pill ? <StatusBadge label={state.pill} tone={state.tone} /> : undefined}
      />
    </Section>
  );
}

/** 可以使用: each service, port and login with its end, and what still keeps it from working. */
function ShareDetails({
  machine,
  row,
  onEdit,
  onFinish,
  onRenew,
}: {
  machine: MachineProps["machine"];
  row: AccessRow;
  onEdit?: () => void;
  onFinish?: () => void;
  onRenew?: () => void;
}) {
  const services = effectivePolicy(machine).services;
  const shared = isShared(row);
  const nothing = !row.services.length && !row.ssh && !row.extra.length;
  return (
    <>
      {row.missing.length > 0 && (
        <Section caption="尚未完成">
          {row.missing.map((item) => (
            <ValueRow key={item} label={missingWords[item]} />
          ))}
          {onFinish ? (
            <ActionRow label="完成" onClick={onFinish} />
          ) : (
            <ValueRow
              label={`等${machine.kind === "LAB" ? "管理員" : "擁有者"}完成`}
              tone="muted"
            />
          )}
        </Section>
      )}
      <Section caption="可以使用" footer={shared ? endWords(row.ends) : undefined}>
        {row.extra === "all" && <ValueRow label="全部連接埠" value="TCP、UDP、ping" />}
        {row.services.map((name) => {
          const service = services.find((item) => item.name === name);
          return (
            <ValueRow
              key={name}
              label={name}
              value={service && `${service.protocol} ${service.port}`}
            />
          );
        })}
        {row.extra !== "all" &&
          row.extra.map((range) => <ValueRow key={portText([range])} label={portText([range])} />)}
        {row.ssh && (
          <ValueRow
            label="SSH"
            value={row.accounts.join("、") || "還沒選帳號"}
            mono={row.accounts.length > 0}
          />
        )}
        {shared && nothing && <ValueRow label="只看狀態" />}
        {row.bound.map((grant) => (
          <ValueRow
            key={grant.id}
            label={grantWords(grant)}
            detail={`只限 ${grant.deviceLabel ?? "一台電腦"} · ${grant.expiresAt ? left(grant.expiresAt) : "不限期"}`}
          />
        ))}
        {shared && row.ends.length > 1 && <PartEnds row={row} />}
        {row.unlisted && onFinish && (
          <ActionRow label="顯示在對方的機器清單" detail="現在只能用位址連線" onClick={onFinish} />
        )}
        {onEdit && <ActionRow label="編輯" onClick={onEdit} />}
        {onRenew && mayHaveLapsed(row) && (
          <ActionRow label="重新啟用" detail={`超過 ${IDLE_DAYS} 天沒用時`} onClick={onRenew} />
        )}
      </Section>
    </>
  );
}

/** The two documents end at different times: each says its own. */
function PartEnds({ row }: { row: AccessRow }) {
  const end = (value: string | null | undefined) => (value ? left(value) : "不限期");
  return (
    <>
      {row.grants.map((grant) => (
        <ValueRow key={grant.id} label="查看與登入" value={end(grant.expiresAt)} />
      ))}
      {row.mesh
        .filter((rule) => !rule.deviceKey)
        .map((rule) => (
          <ValueRow key={rule.id} label="連線" value={end(rule.expiresAt)} />
        ))}
    </>
  );
}

/**
 * How one person logs in. Each person logs in as one local account: by default their same-name
 * account; the owner can point them at another one. The page reflects the rules the server enforces
 * (reserved names, which accounts exist); it never removes anything silently. Changing the account
 * widens access, so it is signed, together with letting the web terminal use it.
 */
function LoginSettings({ machine, access, person }: MachineProps & { person: SshPerson }) {
  const effective = effectivePolicy(machine);
  const signer = usePolicySigner(machine);
  const editing = useAccessEdit(machine);
  const reducer = useReductions(machine);
  const [created] = useLocalAccounts(machine);
  const createdList = created.status === "ready" ? created.value : [];
  const known = [...new Set(createdList.map((account) => account.username))];
  const [picked, setPicked] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const canSign = access.can("sign");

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
  // hsulabd creates accounts on Linux only, and only the one named like the person.
  const canAutoCreate = isLinux(machine) && !autoCreate && selected === same;

  return (
    <>
      {canSign && (selectedMissing || (sameMissing && selected !== same && !autoCreate)) && (
        <div className="px-4 pb-4">
          {autoCreate && selected === same ? (
            <Notice tone="info">
              機器上還沒有 <span className="font-mono">{same}</span>
              。他第一次登入時，會請他在瀏覽器確認建立。
            </Notice>
          ) : selectedMissing ? (
            <Notice
              tone="warning"
              action={
                <span className="flex shrink-0 gap-2">
                  {canAutoCreate && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-8 rounded-full px-3 text-[13px]"
                      onClick={() => signer.sign("開啟自動建立帳號", autoCreateOn(machine))}
                    >
                      開啟自動建立
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 rounded-full px-3 text-[13px]"
                    onClick={() =>
                      document.getElementById("person-choice")?.scrollIntoView({ block: "center" })
                    }
                  >
                    改用其他帳號
                  </Button>
                </span>
              }
            >
              機器上沒有 <span className="font-mono">{account}</span>，用它登入會失敗。
              {!canAutoCreate && "請先在機器上建立這個帳號。"}
            </Notice>
          ) : (
            <Notice tone="info">同名帳號 {same} 不在機器上，自動建立已關閉。</Notice>
          )}
        </div>
      )}

      {canSign ? (
        <Section
          caption="SSH 登入"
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
                    ? "機器上沒有"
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
                  autoFocus={picked === OTHER}
                />
              </FieldRow>
            )}
          </div>
        </Section>
      ) : (
        <Section
          caption="SSH 登入"
          footer={`要更改請找擁有者${machine.ownerName ? `（${machine.ownerName}）` : ""}或簽署者。`}
        >
          <ValueRow
            label="本機帳號"
            value={current || "無"}
            mono={Boolean(current)}
            tone={current ? "default" : "muted"}
          />
        </Section>
      )}

      {canSign && changed && (
        <Section caption="變更" footer={rootish ? undefined : "需要簽署。"}>
          <Row
            label={
              <>
                之後以 <span className="font-mono">{account}</span> 登入
              </>
            }
            detail={
              rootish ? (
                <span className="text-warning">
                  {account === "root"
                    ? "root 能控制整台機器"
                    : `${account} 在 sudo 群組，能取得 root 權限`}
                </span>
              ) : current ? (
                <>
                  原本是 <span className="font-mono">{current}</span>
                </>
              ) : undefined
            }
            trailing={
              <span className="flex shrink-0 items-center gap-2">
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-8 rounded-full px-3 text-[13px]"
                  onClick={() => {
                    setPicked(null);
                    setTyped("");
                  }}
                >
                  取消
                </Button>
                <Button
                  size="sm"
                  className="h-8 rounded-full px-4 text-[13px]"
                  onClick={() =>
                    canSignMesh(machine)
                      ? editing.start({
                          title: "變更登入帳號",
                          edit: () => loginEdit(person.userId, [account]),
                          onDone: () => setPicked(null),
                        })
                      : signer.sign(`${who} 以本機帳號 ${account} 登入`, {
                          kind: "set-ssh-account",
                          userId: person.userId,
                          accounts: [account],
                        })
                  }
                >
                  簽署
                </Button>
              </span>
            }
          />
        </Section>
      )}

      {canSign && person.accounts.length > 0 && (
        <Section caption="停用登入" footer="送出後，設備會中斷進行中的連線。">
          {person.accounts.map((name) => {
            const target = granteeAccount(person.userId, name);
            return (
              <ActionRow
                key={name}
                destructive
                label={person.accounts.length > 1 ? `移除 ${name}` : "停用 SSH 登入"}
                busy={reducer.busy("remove_grantee_account", target)}
                onClick={() =>
                  void reducer.reduce(
                    "remove_grantee_account",
                    `停止 ${who} 以本機帳號 ${name} 登入`,
                    target,
                  )
                }
              />
            );
          })}
        </Section>
      )}
      {signer.sheet}
      {editing.sheet}
    </>
  );
}
