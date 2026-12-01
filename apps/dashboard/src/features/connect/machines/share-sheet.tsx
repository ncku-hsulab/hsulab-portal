import { Check, Search, UsersRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { InitialAvatar } from "@/components/initial-avatar";
import { Field, settingsInput } from "@/components/settings-page";
import { Segmented } from "@/components/segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { searchPeople, uploadPolicy, revokeGrant } from "../api/client";
import type { Grantee, MachineDetail, Permission } from "../api/types";
import { durations, durationSeconds, isAccountName, type DurationValue } from "../lib/format";
import { NoSigningDevice } from "../lib/no-signing-device";
import { useConnect, useConnectRefresh } from "../lib/query";
import { policyTime } from "../signing/document";
import { announceApplied } from "../signing/review";
import { SigningSheet } from "../signing/signing-sheet";
import { policyPreparer } from "../signing/use-signing";
import { namesFor } from "./machine-screen";

type Pick = { grantee: Grantee; name: string; username?: string };

/** 分享 (proposal §2.4): who, what, until when; then the review and signature. */
export function ShareSheet({
  machine,
  open,
  onOpenChange,
}: {
  machine: MachineDetail;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const [debounced, setDebounced] = useState("");
  const [pick, setPick] = useState<Pick | null>(null);
  /** A person without a signing device whose explanation is open. */
  const [unready, setUnready] = useState<string | null>(null);
  const [forward, setForward] = useState(true);
  const [ssh, setSsh] = useState(false);
  const [accounts, setAccounts] = useState<string[]>([]);
  const [accountDraft, setAccountDraft] = useState("");
  // D8: the owner's share sheet starts at 7 天; 永久 is one tap away, with its warning.
  const [duration, setDuration] = useState<DurationValue>("604800");
  const refresh = useConnectRefresh();
  // The grant in the review being signed, so 復原 revokes exactly that one.
  const signedGrant = useRef<string | null>(null);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(query.trim()), 200);
    return () => window.clearTimeout(timer);
  }, [query]);
  const [results] = useConnect(["people", debounced], (signal) => searchPeople(debounced, signal), {
    enabled: open && debounced.length > 0 && !pick,
  });
  const portalCert = machine.policy?.ssh.portalCert ?? false;
  const permissions: Permission[] = [
    "VIEW",
    ...(forward ? ["FORWARD" as const] : []),
    ...(ssh ? ["SSH" as const] : []),
  ];
  const valid = pick !== null && (forward || ssh) && (!ssh || !portalCert || accounts.length > 0);

  function addAccount() {
    const value = accountDraft.trim();
    if (isAccountName(value) && !accounts.includes(value)) setAccounts([...accounts, value]);
    setAccountDraft("");
  }

  const form = (
    <div className="grid gap-6">
      <Field id="share-who" label="分享給">
        {pick ? (
          <div className="flex min-h-12 items-center gap-3 rounded-xl bg-accent px-3.5">
            {pick.grantee.type === "role" ? (
              <UsersRound className="size-5" aria-hidden />
            ) : (
              <InitialAvatar name={pick.name} className="size-7 text-[12px]" />
            )}
            <span className="min-w-0 flex-1 text-[15px]">
              {pick.name}
              {pick.username && (
                <span className="ml-1.5 text-[13px] text-muted-foreground">@{pick.username}</span>
              )}
            </span>
            <button
              type="button"
              className="min-h-9 rounded-full px-3 text-[13px] text-muted-foreground hover:bg-background/60 hover:text-foreground"
              onClick={() => setPick(null)}
            >
              更換
            </button>
          </div>
        ) : (
          <>
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="share-who"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="名字、@帳號或 email，或角色"
                className={cn(settingsInput, "pl-10")}
                autoComplete="off"
              />
            </div>
            {results.status === "ready" && (
              <ul className="grid grid-cols-[minmax(0,1fr)] gap-0.5" aria-label="搜尋結果">
                {results.value.roles.map((role) => (
                  <li key={`role-${role.id}`}>
                    <button
                      type="button"
                      className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-muted"
                      onClick={() =>
                        setPick({
                          grantee: { type: "role", id: role.id },
                          name: `角色 ${role.name}`,
                        })
                      }
                    >
                      <UsersRound className="size-5 text-muted-foreground" aria-hidden />
                      <span className="text-[15px]">角色 {role.name}</span>
                    </button>
                  </li>
                ))}
                {results.value.people.map((person) => {
                  // A grant pins the person's chain root (S6): without a chain there is none
                  // yet, so the row explains how they make one instead of picking them.
                  const noChain = !person.chainRootKeyId;
                  const explaining = noChain && unready === person.id;
                  return (
                    <li key={person.id}>
                      <button
                        type="button"
                        aria-expanded={noChain ? explaining : undefined}
                        className="flex min-h-11 w-full items-center gap-3 rounded-xl px-3 text-left hover:bg-muted"
                        onClick={() => {
                          if (noChain) {
                            setUnready(explaining ? null : person.id);
                            return;
                          }
                          setPick({
                            grantee: {
                              type: "user",
                              id: person.id,
                              chainRootKeyId: person.chainRootKeyId ?? undefined,
                            },
                            name: person.name,
                            username: person.username,
                          });
                          // Same-name account by default (design §1, account mapping).
                          if (isAccountName(person.username)) setAccounts([person.username]);
                        }}
                      >
                        <InitialAvatar name={person.name} className="size-7 text-[12px]" />
                        <span className="min-w-0 flex-1 text-[15px]">
                          {person.name}
                          <span className="ml-1.5 text-[13px] text-muted-foreground">
                            @{person.username}
                          </span>
                          {noChain && (
                            <span className="block text-[12.5px] text-muted-foreground">
                              還沒有簽名裝置 · 看怎麼建立
                            </span>
                          )}
                        </span>
                      </button>
                      {explaining && (
                        <div className="px-1 pt-1 pb-2">
                          <NoSigningDevice name={person.name} after="建好後再回來分享。" />
                        </div>
                      )}
                    </li>
                  );
                })}
                {results.value.roles.length + results.value.people.length === 0 && (
                  <li className="px-3 py-2 text-[13px] text-muted-foreground">找不到符合的成員</li>
                )}
              </ul>
            )}
          </>
        )}
      </Field>

      <fieldset className="m-0 grid gap-1 border-0 p-0">
        <legend className="mb-2 text-[13px] text-muted-foreground">可以做什麼</legend>
        <CheckRow
          id="share-forward"
          checked={forward}
          onChange={setForward}
          title="使用服務"
          hint="連到你公開的服務。查看機器狀態一律包含。"
        />
        <CheckRow
          id="share-ssh"
          checked={ssh}
          onChange={setSsh}
          title="SSH"
          hint="用 ssh 登入這台機器。"
        />
      </fieldset>

      {ssh &&
        (portalCert ? (
          <Field id="share-account" label="本機帳號">
            <div className="flex flex-wrap gap-2">
              {accounts.map((account) => (
                <button
                  key={account}
                  type="button"
                  aria-label={`移除 ${account}`}
                  onClick={() => setAccounts(accounts.filter((item) => item !== account))}
                  className={cn(
                    "inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-[13.5px]",
                    account === "root" ? "bg-warning-soft text-warning" : "bg-accent",
                  )}
                >
                  <Check className="size-3.5" aria-hidden />
                  {account}
                </button>
              ))}
            </div>
            <Input
              id="share-account"
              value={accountDraft}
              onChange={(event) => setAccountDraft(event.target.value.toLowerCase())}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addAccount();
                }
              }}
              onBlur={addAccount}
              placeholder={pick?.username ?? "帳號名稱"}
              className={settingsInput}
            />
            <p className="text-[12.5px] text-muted-foreground">按 Enter 加入。預設用同名的帳號。</p>
          </Field>
        ) : (
          <p className="text-[13px] text-pretty text-muted-foreground">
            對方用自己的金鑰或密碼登入。要用入口憑證登入，先到 SSH 開啟。
          </p>
        ))}

      <Field label="期限">
        <Segmented
          label="期限"
          value={duration}
          onChange={setDuration}
          options={durations.map((option) => ({ value: option.value, label: option.label }))}
        />
        {duration === "forever" && (
          <p className="text-[13px] text-warning">永久有效，不會自動結束，需要你手動撤銷。</p>
        )}
      </Field>
    </div>
  );

  return (
    <SigningSheet
      open={open}
      onOpenChange={onOpenChange}
      title={`分享 ${machine.name}`}
      machine={machine.name}
      link={ssh ? "SSH" : "分享"}
      hero={{
        from: { kind: "machine", label: machine.name },
        to:
          pick?.grantee.type === "role"
            ? { kind: "account", label: pick.name }
            : { kind: "person", label: pick?.name ?? "對方" },
      }}
      form={form}
      canContinue={valid}
      prepare={() => {
        const seconds = durationSeconds(duration);
        const grantId = crypto.randomUUID();
        signedGrant.current = grantId;
        return policyPreparer(
          machine.id,
          {
            kind: "add-grant",
            grant: {
              id: grantId,
              grantee: pick!.grantee,
              permissions,
              sshAccounts: ssh && portalCert ? accounts : [],
              expiresAt: seconds ? policyTime(new Date(Date.now() + seconds * 1000)) : undefined,
            },
          },
          {
            ...namesFor(machine),
            person: (grantee) =>
              grantee.id === pick!.grantee.id ? pick!.name : namesFor(machine).person(grantee),
          },
        );
      }}
      submit={(envelope) => uploadPolicy(machine.id, envelope)}
      onDone={(applied) => {
        void refresh();
        setPick(null);
        setQuery("");
        announceApplied({
          machine: machine.name,
          applied,
          undo: async () => {
            if (signedGrant.current) await revokeGrant(machine.id, signedGrant.current);
            await refresh();
          },
        });
      }}
    />
  );
}

function CheckRow({
  id,
  checked,
  onChange,
  title,
  hint,
}: {
  id: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  title: string;
  hint: string;
}) {
  return (
    <label htmlFor={id} className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl py-2">
      <Checkbox id={id} checked={checked} onCheckedChange={(value) => onChange(value === true)} />
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{title}</span>
        <span className="block text-[13px] text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}
