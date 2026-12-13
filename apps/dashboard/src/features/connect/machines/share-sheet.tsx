import { UsersRound } from "lucide-react";
import { Fragment, useEffect, useRef, useState } from "react";
import { CheckRows, ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import {
  FieldRow,
  Footnote,
  ProfileRow,
  RowButton,
  RowIcon,
  Section,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { Input } from "@ncku-hsulab/ui/input";
import { searchPeople, uploadPolicy, revokeGrant } from "../api/client";
import type { Grantee, MachineDetail, Permission } from "../api/types";
import {
  durations,
  durationSeconds,
  isAccountName,
  permanentShareHint,
  permissionLabel,
  type DurationValue,
} from "../lib/format";
import { NoSigningDevice } from "../lib/no-signing-device";
import { useConnect, useConnectRefresh } from "../lib/query";
import { policyTime } from "../signing/document";
import { announceApplied } from "../signing/review";
import { SigningSheet } from "../signing/signing-sheet";
import { policyPreparer } from "../signing/use-signing";
import { namesFor } from "./machine-screen";
import { ValueText } from "@ncku-hsulab/ui/value-text";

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
    <>
      <Section caption="分享給">
        {pick ? (
          <ProfileRow
            avatar={
              pick.grantee.type === "role" ? (
                <RowIcon icon={UsersRound} />
              ) : (
                <InitialAvatar name={pick.name} className="size-8 text-[13px]" />
              )
            }
            name={pick.name}
            subtitle={pick.username && `@${pick.username}`}
            trailing={<RowButton onClick={() => setPick(null)}>更換</RowButton>}
          />
        ) : (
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
            {results.status === "ready" && (
              <>
                {results.value.roles.map((role) => (
                  <ProfileRow
                    key={`role-${role.id}`}
                    avatar={<RowIcon icon={UsersRound} />}
                    name={`角色 ${role.name}`}
                    onClick={() =>
                      setPick({
                        grantee: { type: "role", id: role.id },
                        name: `角色 ${role.name}`,
                      })
                    }
                  />
                ))}
                {results.value.people.map((person) => {
                  // A grant pins the person's chain root (S6): without a chain there is none
                  // yet, so the row explains how they make one instead of picking them.
                  const noChain = !person.chainRootKeyId;
                  const explaining = noChain && unready === person.id;
                  return (
                    <Fragment key={person.id}>
                      <ProfileRow
                        avatar={<InitialAvatar name={person.name} className="size-8 text-[13px]" />}
                        name={person.name}
                        subtitle={
                          noChain ? `@${person.username} · 還沒開啟簽署` : `@${person.username}`
                        }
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
                      />
                      {explaining && (
                        <li className="px-4 pb-3">
                          <NoSigningDevice name={person.name} after="建好後再回來分享。" />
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
        )}
      </Section>

      <Section caption="可以做什麼" info="查看機器狀態一律包含。">
        <CheckRows
          options={[
            {
              key: "forward",
              label: permissionLabel.FORWARD,
              hint: "連到這台機器在 Connect 設定的所有服務",
            },
            {
              key: "ssh",
              label: "SSH 登入",
              hint: portalCert ? "使用指定帳號登入這台機器" : "使用主機接受的金鑰或密碼登入",
            },
          ]}
          value={[...(forward ? ["forward"] : []), ...(ssh ? ["ssh"] : [])]}
          onChange={(next) => {
            setForward(next.includes("forward"));
            setSsh(next.includes("ssh"));
          }}
        />
      </Section>

      {ssh &&
        (portalCert ? (
          <Section caption="本機帳號" footer="按 Enter 加入。預設用同名的帳號。">
            {accounts.map((account) => (
              <ValueRow
                key={account}
                label={
                  <ValueText truncate="middle" mono>
                    {account}
                  </ValueText>
                }
                value={account === "root" ? "管理權限" : undefined}
                tone="warn"
                trailing={
                  <RowButton
                    destructive
                    label={`移除 ${account}`}
                    onClick={() => setAccounts(accounts.filter((item) => item !== account))}
                  >
                    移除
                  </RowButton>
                }
              />
            ))}
            <FieldRow id="share-account" label="加入帳號">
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
                className={insetControl}
              />
            </FieldRow>
          </Section>
        ) : (
          <Footnote className="-mt-4 mb-6 px-4">
            如需使用 HsuLab 帳號，請先到「SSH 與終端機」開啟。
          </Footnote>
        ))}

      <Section
        caption="期限"
        footer={
          duration === "forever" ? (
            <span className="text-warning">{permanentShareHint}</span>
          ) : undefined
        }
      >
        <ChoiceRows
          name="share-duration"
          value={duration}
          onChange={setDuration}
          options={durations.map((option) => ({ value: option.value, label: option.label }))}
        />
      </Section>
    </>
  );

  return (
    <SigningSheet
      tour="share-sheet"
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
          grant: true,
          undo: async () => {
            if (signedGrant.current) await revokeGrant(machine.id, signedGrant.current);
            await refresh();
          },
        });
      }}
    />
  );
}
