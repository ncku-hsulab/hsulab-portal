import { UsersRound } from "lucide-react";
import { Fragment, useEffect, useState } from "react";
import { CheckRows, ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Input } from "@ncku-hsulab/ui/input";
import {
  FieldRow,
  NavigationRow,
  ProfileRow,
  RowButton,
  RowIcon,
  Section,
  ToggleRow,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";
import { searchPeople } from "../api/client";
import type { Grantee, MachineDetail } from "../api/types";
import {
  durationLabel,
  durations,
  durationsWithin,
  isAccountName,
  left,
  permanentShareHint,
  type DurationValue,
} from "../lib/format";
import { NoSigningDevice } from "../lib/no-signing-device";
import { useConnect } from "../lib/query";
import type { MeshPorts } from "../signing/mesh";
import { shareable, whoName, type AccessRow } from "./access-model";
import { portInputs, readPortInputs, type PortInputs } from "./mesh-rules";
import { PortFields } from "./port-fields";
import { effectivePolicy } from "./reductions";
import { heldBy, shareOf, type Share } from "./share";
import { accountChoices } from "./ssh-people";

type Pick = { who: Grantee; name: string; username: string };

const EVERY = "*every";
const SSH = "*ssh";
type More = "none" | "custom" | "all" | "view";

/** What the form starts with: the share a person has, or one service (else SSH) for a new one. */
type Draft = {
  services: string[];
  every: boolean;
  ssh: boolean;
  accounts: string[];
  more: More;
  ports: PortInputs;
  /** The end it has now, kept until another is chosen. */
  end: string | null | undefined;
  /** "ask": nothing is chosen yet, and it has to be. "asked": a time only the request names. */
  duration: DurationValue | "keep" | "ask" | "asked";
};

function draftOf(row: AccessRow | undefined, names: readonly string[], service?: string): Draft {
  const base = {
    services: [] as string[],
    every: false,
    ssh: false,
    accounts: [] as string[],
    more: "none" as More,
    ports: portInputs([]),
    end: undefined,
    // D8: a new share starts at 7 天.
    duration: "604800" as const,
  };
  // What one request gave one computer is not edited here.
  if (!row || (!row.grants.length && !row.mesh.some((grant) => !grant.deviceKey))) {
    const first = service ?? names[0];
    return { ...base, services: first ? [first] : [], ssh: !first };
  }
  const now = shareOf(row);
  const custom = now.extra !== "all" && now.extra.length > 0;
  const nothing = !now.every && !now.services.length && !row.ssh && !custom;
  return {
    ...base,
    every: now.every,
    services: [...new Set([...now.services, ...(service ? [service] : [])])],
    ssh: row.ssh,
    accounts: now.accounts,
    more: now.extra === "all" ? "all" : custom ? "custom" : nothing && !service ? "view" : "none",
    ports: portInputs(now.extra),
    end: now.expiresAt,
    duration: "keep",
  };
}

/** What someone asked for, to answer with a share. */
export type ShareAsk = {
  who: Grantee;
  name: string;
  /** 使用服務. */
  forward: boolean;
  /** SSH, as these accounts (none named: the form asks). */
  ssh: boolean;
  accounts: string[];
  durationSec: number | null;
};

/**
 * The person's share as it is, with what they ask for added. A share has one end: when something is
 * added to it, neither the one it has nor the one asked for is assumed (a part would last longer
 * than anyone asked, or be cut short), and the form asks. Never longer than what was asked for.
 */
export function answerDraft(draft: Draft, ask: ShareAsk, shared: boolean, now = Date.now()): Draft {
  const later = ask.durationSec === null ? Infinity : now + ask.durationSec * 1000;
  const longer = shared && draft.end !== undefined && (!draft.end || Date.parse(draft.end) > later);
  const adds =
    (ask.forward && !draft.every) ||
    (ask.ssh && !draft.ssh) ||
    ask.accounts.some((account) => !draft.accounts.includes(account));
  const oneEnd = !shared || (draft.end === null && ask.durationSec === null);
  return {
    ...draft,
    every: draft.every || ask.forward,
    services: shared && !ask.forward ? draft.services : [],
    ssh: draft.ssh || ask.ssh,
    accounts: [...new Set([...draft.accounts, ...ask.accounts])],
    more: draft.more === "view" ? "none" : draft.more,
    duration:
      adds && !oneEnd
        ? "ask"
        : longer
          ? "keep"
          : (durationsWithin(ask.durationSec).at(-1)?.value ?? "asked"),
  };
}

/**
 * How long an answer may last: as long as asked, or as the share already does. Connect refuses an
 * approval that gives more (PROTOCOL.md 12.32), so the form never offers it.
 */
export function answerDurations(ask: ShareAsk, end: string | null | undefined, now = Date.now()) {
  const within = durationsWithin(ask.durationSec);
  const held = end === undefined ? 0 : end === null ? Infinity : Date.parse(end);
  const options = durations.filter(
    (option) =>
      within.includes(option) ||
      (option.seconds === null ? held === Infinity : now + option.seconds * 1000 <= held),
  );
  return within.length || ask.durationSec === null
    ? options
    : [{ value: "asked" as const, label: durationLabel(ask.durationSec) }, ...options];
}

export type ShareChoice = { share: Share; turnOn: boolean; row: AccessRow | undefined };

/**
 * 分享, the one form for a new share and for editing one: who, what they may use, until when.
 * What it needs on the machine (SSH turned on) is chosen here and signed with the share.
 */
export function ShareForm({
  machine,
  rows,
  row: editing,
  service,
  ask,
  open,
  onClose,
  onSubmit,
}: {
  machine: MachineDetail;
  rows: readonly AccessRow[];
  /** The person whose share is edited; none for a new one. */
  row?: AccessRow;
  /** A service to start with (分享 on its page). */
  service?: string;
  /** What someone asked for: the form starts with it. */
  ask?: ShareAsk;
  /** Hidden while the signature is asked for, so 返回 finds it as it was. */
  open: boolean;
  onClose: () => void;
  onSubmit: (choice: ShareChoice) => void;
}) {
  const effective = effectivePolicy(machine);
  const services = shareable(effective.services);
  const names = services.map((item) => item.name);
  const [pick, setPick] = useState<Pick | null>(
    ask
      ? { who: ask.who, name: ask.name, username: editing?.username ?? "" }
      : editing
        ? { who: editing.who, name: editing.name, username: editing.username }
        : null,
  );
  const [draft, setDraft] = useState(() => {
    const start = draftOf(editing, names, service);
    if (!ask) return start;
    const held = heldBy(editing);
    return answerDraft({ ...start, ...held }, ask, start.end !== undefined);
  });
  const [typed, setTyped] = useState("");
  const [turnOn, setTurnOn] = useState(true);
  const [error, setError] = useState("");
  const row = pick && rows.find((item) => item.key === `${pick.who.type}/${pick.who.id}`);
  const patch = (value: Partial<Draft>) => {
    setError("");
    setDraft((now) => ({ ...now, ...value }));
  };

  const role = pick?.who.type === "role";
  const noCertificates = machine.portalCertSupported === false || /windows/i.test(machine.os ?? "");
  const noSsh = role
    ? "SSH 只能分享給成員"
    : noCertificates
      ? "這台機器不支援 HsuLab 帳號登入"
      : null;
  const ssh = draft.ssh && !noSsh;
  const off = !effective.sshEnabled
    ? "這台機器的 SSH 已關閉"
    : !effective.portalCert
      ? "HsuLab 帳號登入已關閉"
      : null;

  const same =
    pick &&
    isAccountName(pick.username) &&
    !machine.sshd?.accounts.some((item) => item.username === pick.username && item.system)
      ? pick.username
      : "";
  // An answer gives nothing beyond what was asked for and what the share already gives.
  const only = ask?.accounts.length
    ? [...new Set([...ask.accounts, ...heldBy(row ?? undefined).accounts])]
    : null;
  const mayEvery = !ask || ask.forward || Boolean(row?.every);
  const lengths = ask ? answerDurations(ask, draft.end) : durations;
  const accountOptions = accountChoices(
    machine,
    { accounts: draft.accounts, system: "", missing: [] },
    same,
    only ?? [],
  ).filter((option) => !only || only.includes(option.name));
  const chosen = draft.every || draft.services.length > 0 || ssh || draft.more !== "none";
  const valid =
    pick !== null &&
    chosen &&
    (!ask?.ssh || (ssh && (!only || ask.accounts.some((name) => draft.accounts.includes(name))))) &&
    (!ssh || (draft.accounts.length > 0 && (!off || turnOn))) &&
    (draft.more !== "custom" || Boolean(draft.ports.TCP.trim() || draft.ports.UDP.trim()));

  function choose(next: Pick) {
    setPick(next);
    const known = rows.find((item) => item.key === `${next.who.type}/${next.who.id}`);
    // Someone who has a share already: this edits it, so nobody is listed twice.
    const start = draftOf(known, names, service);
    const account = isAccountName(next.username) ? [next.username] : [];
    setDraft({ ...start, accounts: start.accounts.length ? start.accounts : account });
  }

  function addAccount() {
    const value = typed.trim();
    if (isAccountName(value) && !draft.accounts.includes(value))
      patch({ accounts: [...draft.accounts, value] });
    setTyped("");
  }

  function submit() {
    if (!pick || !valid) return;
    if (draft.duration === "ask") return setError("先選期限。");
    let extra: MeshPorts = [];
    try {
      if (draft.more === "all") extra = "all";
      else if (draft.more === "custom") extra = readPortInputs(draft.ports, row?.extra ?? []);
    } catch (failure) {
      return setError(errorMessage(failure, "請檢查連接埠。"));
    }
    const seconds =
      draft.duration === "asked"
        ? ask?.durationSec
        : durations.find((option) => option.value === draft.duration)?.seconds;
    onSubmit({
      row: row ?? undefined,
      turnOn: ssh && turnOn,
      share: {
        who: pick.who,
        name: pick.name,
        every: draft.every,
        services: draft.every ? names : draft.services,
        extra,
        accounts: ssh ? draft.accounts : [],
        expiresAt: draft.duration === "keep" ? (draft.end ?? null) : null,
        ...(seconds && { lasts: seconds }),
      },
    });
  }

  const selected = [...(draft.every ? [EVERY, ...names] : draft.services), ...(ssh ? [SSH] : [])];
  return (
    <EditSheet
      tour="share-sheet"
      open={open}
      onOpenChange={(next) => !next && onClose()}
      title={ask ? "核准請求" : editing || draft.end !== undefined ? "編輯分享" : "分享"}
      description={machine.name}
      submitLabel="繼續"
      disabled={!valid}
      error={error || undefined}
      onSubmit={submit}
    >
      <Section caption="分享給">
        {pick ? (
          <ProfileRow
            avatar={
              role ? (
                <RowIcon icon={UsersRound} />
              ) : (
                <InitialAvatar name={pick.name} className="size-8 text-[13px]" />
              )
            }
            name={whoName(pick)}
            subtitle={pick.username && `@${pick.username}`}
            trailing={
              editing || ask ? undefined : <RowButton onClick={() => setPick(null)}>更換</RowButton>
            }
          />
        ) : (
          <PeopleSearch onPick={choose} />
        )}
      </Section>
      {pick?.who.type === "user" && editing && (
        <CurrentChain pick={pick} onChange={(who) => setPick({ ...pick, who })} />
      )}

      <Section caption="可以使用" info="對方一律看得到機器狀態。服務從已加入 Connect 的電腦連線。">
        <CheckRows
          options={[
            ...(mayEvery && (services.length > 1 || draft.every)
              ? [{ key: EVERY, label: "所有服務", hint: "之後新增的服務要再確認一次" }]
              : []),
            ...services.map((item) => ({
              key: item.name,
              label: item.name,
              hint: `${item.protocol} ${item.port}`,
              disabled: draft.every,
            })),
            {
              key: SSH,
              label: "SSH",
              hint: noSsh ?? "在瀏覽器開啟終端機",
              disabled: noSsh !== null || Boolean(ask?.ssh),
            },
          ]}
          value={selected}
          onChange={(next) => {
            const every = next.includes(EVERY);
            patch({
              every,
              services: every || draft.every ? [] : next.filter((key) => names.includes(key)),
              ssh: next.includes(SSH),
              more: draft.more === "view" && next.length ? "none" : draft.more,
            });
          }}
        />
      </Section>

      {ssh && (
        <Section
          caption="SSH 帳號"
          footer={
            only
              ? "只能選對方請求的帳號。"
              : draft.accounts.length
                ? undefined
                : "選一個機器上的帳號。"
          }
        >
          {off && <ToggleRow label="一併開啟" detail={off} checked={turnOn} onChange={setTurnOn} />}
          <CheckRows
            options={accountOptions.map((option) => ({
              key: option.name,
              label: option.name,
              hint: option.missing
                ? "機器上沒有"
                : option.name === "root"
                  ? "能控制整台機器"
                  : option.name === same
                    ? "同名"
                    : undefined,
            }))}
            value={draft.accounts}
            onChange={(accounts) => patch({ accounts })}
          />
          {!only && (
            <FieldRow id="share-account" label="其他帳號">
              <Input
                id="share-account"
                value={typed}
                onChange={(event) => setTyped(event.target.value.toLowerCase())}
                onKeyDown={(event) => {
                  if (event.key !== "Enter") return;
                  event.preventDefault();
                  addAccount();
                }}
                onBlur={addAccount}
                placeholder="帳號名稱"
                autoCapitalize="none"
                autoComplete="off"
                className={insetControl}
              />
            </FieldRow>
          )}
        </Section>
      )}

      <MoreAccess draft={draft} patch={patch} viewOnly={!ask} />

      <Section
        caption="期限"
        info="不限期的連線 30 天沒用會停止，重新啟用後才能再連線。"
        footer={
          draft.duration === "forever" ? (
            <span className="text-warning">{permanentShareHint}</span>
          ) : draft.duration === "ask" ? (
            "選一個期限，整筆分享都適用。"
          ) : undefined
        }
      >
        <ChoiceRows<Draft["duration"]>
          name="share-duration"
          value={draft.duration}
          onChange={(duration) => patch({ duration })}
          options={[
            ...(draft.end === undefined
              ? []
              : [
                  {
                    value: "keep" as const,
                    label: "不變",
                    hint: draft.end ? left(draft.end) : "不限期",
                  },
                ]),
            ...lengths.map((option) => ({
              value: option.value,
              label: option.label,
            })),
          ]}
        />
      </Section>
    </EditSheet>
  );
}

/** 進階: ports no service stands for, everything, or only the machine's state. */
function MoreAccess({
  draft,
  patch,
  viewOnly,
}: {
  draft: Draft;
  patch: (value: Partial<Draft>) => void;
  /** 只看狀態 may be chosen: it answers no request. */
  viewOnly: boolean;
}) {
  const [open, setOpen] = useState(draft.more !== "none");
  if (!open && draft.more === "none")
    return (
      <Section>
        <NavigationRow
          title="進階"
          subtitle={viewOnly ? "連接埠、只看狀態" : "連接埠"}
          onClick={() => setOpen(true)}
        />
      </Section>
    );
  return (
    <Section caption="進階">
      <ChoiceRows<More>
        name="share-more"
        value={draft.more}
        options={[
          { value: "none", label: "只有上面選的" },
          { value: "custom", label: "加上指定連接埠" },
          { value: "all", label: "全部連接埠", hint: "所有 TCP、UDP 和 ping" },
          ...(viewOnly ? [{ value: "view" as const, label: "只看狀態" }] : []),
        ]}
        onChange={(more) =>
          patch(more === "view" ? { more, services: [], every: false, ssh: false } : { more })
        }
      />
      {draft.more === "custom" && (
        <PortFields value={draft.ports} onChange={(ports) => patch({ ports })} />
      )}
    </Section>
  );
}

/**
 * A share names the person's signing chain. If they started a new one since, saving the share
 * again names that one.
 */
function CurrentChain({ pick, onChange }: { pick: Pick; onChange: (who: Grantee) => void }) {
  const query = pick.username || pick.name;
  const [found] = useConnect(["people", query], (signal) => searchPeople(query, signal));
  const root =
    found.status === "ready"
      ? found.value.people.find((person) => person.id === pick.who.id)?.chainRootKeyId
      : undefined;
  useEffect(() => {
    if (root && root !== pick.who.chainRootKeyId) onChange({ ...pick.who, chainRootKeyId: root });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once the directory answers
  }, [root]);
  return null;
}

function PeopleSearch({ onPick }: { onPick: (pick: Pick) => void }) {
  const [query, setQuery] = useState("");
  const [search, setSearch] = useState("");
  /** A person without a signing device whose explanation is open. */
  const [unready, setUnready] = useState<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(query.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [query]);
  const [results] = useConnect(["people", search], (signal) => searchPeople(search, signal), {
    enabled: search.length > 0,
  });
  return (
    <>
      <FieldRow id="share-who" label="搜尋">
        <Input
          id="share-who"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="名字、@帳號、email 或角色"
          className={insetControl}
          autoComplete="off"
        />
      </FieldRow>
      {search && results.status === "error" && <ValueRow label={results.message} disabled />}
      {search && results.status === "ready" && (
        <>
          {results.value.roles.map((role) => (
            <ProfileRow
              key={`role-${role.id}`}
              avatar={<RowIcon icon={UsersRound} />}
              name={`角色 ${role.name}`}
              onClick={() =>
                onPick({
                  who: { type: "role", id: role.id },
                  name: role.name,
                  username: "",
                })
              }
            />
          ))}
          {results.value.people.map((person) => {
            // A grant pins the person's chain root (S6): without a chain there is none yet, so
            // the row explains how they make one instead of picking them.
            const root = person.chainRootKeyId;
            const explaining = !root && unready === person.id;
            return (
              <Fragment key={person.id}>
                <ProfileRow
                  avatar={<InitialAvatar name={person.name} className="size-8 text-[13px]" />}
                  name={person.name}
                  subtitle={root ? `@${person.username}` : `@${person.username} · 還沒開啟簽署`}
                  onClick={() =>
                    root
                      ? onPick({
                          who: { type: "user", id: person.id, chainRootKeyId: root },
                          name: person.name,
                          username: person.username,
                        })
                      : setUnready(explaining ? null : person.id)
                  }
                />
                {explaining && (
                  <li className="px-4 pb-3">
                    <NoSigningDevice name={person.name} after="開啟後再回來分享。" />
                  </li>
                )}
              </Fragment>
            );
          })}
          {results.value.roles.length + results.value.people.length === 0 && (
            <ValueRow label="找不到符合的成員" disabled />
          )}
        </>
      )}
    </>
  );
}
