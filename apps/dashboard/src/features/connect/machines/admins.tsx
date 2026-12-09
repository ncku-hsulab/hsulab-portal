import { Boxes, ShieldAlert, ShieldCheck, ShieldOff } from "lucide-react";
import { useState } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import {
  ActionRow,
  FieldRow,
  Section,
  ToggleRow,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { isAccountName } from "../lib/format";
import { ROOT } from "../signing/document";
import { MachineHeader, personName, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";

/**
 * What every current Portal administrator may do on this machine (PROTOCOL.md 12.28): log in over SSH as the
 * accounts chosen here, log in as root, and reach the published services. Each switch is one signed version of
 * its own field; turning one off is signed too, so the machine confirms it (「已生效」). 「立即停止所有管理員存取」
 * is the unsigned emergency switch (disable_admins). None of it expires.
 */
export function AdminsPage({ machine, access }: MachineProps) {
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const effective = effectivePolicy(machine);
  const state = adminState(machine, effective.adminsAccounts, effective.adminsTunnel);
  const canSign = access.can("sign");
  const [addingRoot, setAddingRoot] = useState(false);
  const [closingRoot, setClosingRoot] = useState(false);
  const [typed, setTyped] = useState("");

  const sshOn = state.accounts.length > 0 || state.root;
  const candidates = [
    ...new Set([...state.accounts, ...(machine.sshd?.loginAccounts ?? [])]),
  ].filter((name) => name !== ROOT);
  const rootReason =
    state.rootLogin === "allowed"
      ? null
      : state.rootLogin === "refused"
        ? "這台設備的 sshd 不允許 root 登入"
        : "設備還沒回報 sshd 是否允許 root";
  // Root through someone's own share stays after the administrators' root is closed: name them.
  const rootByShare = machine.grants
    .filter(
      (grant) =>
        !grant.revokedAt && grant.permissions.includes("SSH") && grant.sshAccounts.includes(ROOT),
    )
    .map((grant) => grant.granteeName ?? personName(machine, grant.grantee));

  const setAccounts = (accounts: string[]) =>
    signer.sign(
      accounts.length || state.root ? "管理員登入帳號" : "關閉管理員 SSH",
      accounts.length || state.root
        ? { kind: "set-admin-ssh", accounts }
        : { kind: "set-admin-ssh", accounts: [], off: true },
    );
  const addTyped = () => {
    const name = typed.trim();
    if (!isAccountName(name) || name === ROOT || state.accounts.includes(name)) return;
    setTyped("");
    setAccounts([...state.accounts, name]);
  };

  return (
    <>
      <MachineHeader title="Portal 管理員" />
      <Section
        caption="SSH"
        info="所有現任 Portal 管理員都能用 HsuLab 帳號登入下列本機帳號。管理員登入要用 Passkey，每次登入都記在「活動」，包括用哪個帳號。不限期，直到關閉。"
        footer={footerOf(machine, effective.sshEnabled, state.pending)}
      >
        {canSign ? (
          <ToggleRow
            icon={ShieldCheck}
            label="允許管理員 SSH"
            detail={
              sshOn
                ? `以 ${[...state.accounts, ...(state.root ? [ROOT] : [])].join("、")} 登入`
                : "選一個本機帳號開啟"
            }
            checked={sshOn}
            // Turning it on is choosing an account below.
            disabled={!sshOn}
            onChange={(value) =>
              !value &&
              signer.sign("關閉管理員 SSH", { kind: "set-admin-ssh", accounts: [], off: true })
            }
          />
        ) : (
          <ValueRow
            icon={ShieldCheck}
            label="管理員 SSH"
            value={sshOn ? [...state.accounts, ...(state.root ? [ROOT] : [])].join("、") : "關閉"}
          />
        )}
        {canSign &&
          candidates.map((name) => (
            <ToggleRow
              key={name}
              label={<span className="font-mono">{name}</span>}
              checked={state.accounts.includes(name)}
              onChange={(value) =>
                setAccounts(
                  value
                    ? [...state.accounts, name]
                    : state.accounts.filter((account) => account !== name),
                )
              }
            />
          ))}
        {canSign && (
          <FieldRow
            id="admin-account-other"
            label={candidates.length ? "其他帳號" : "本機帳號"}
            hint={
              typed && !isAccountName(typed.trim()) ? "小寫英數字、_ 或 -，最多 32 字" : undefined
            }
          >
            <span className="flex items-center gap-2">
              <input
                id="admin-account-other"
                className={insetControl}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && addTyped()}
                placeholder="例如 lab"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
              />
              <Button
                size="sm"
                variant="ghost"
                disabled={!isAccountName(typed.trim()) || typed.trim() === ROOT}
                onClick={addTyped}
              >
                加入
              </Button>
            </span>
          </FieldRow>
        )}
      </Section>

      <Section
        caption="root"
        info={
          state.rootLogin === null
            ? "較舊的 hsulabd 不會回報 sshd 是否允許 root。在設備上執行 hsulab update，更新後就能開啟。hsulabd 不會更改 sshd 的設定。"
            : "依設備 sshd 的 PermitRootLogin。hsulabd 不會更改這個設定。"
        }
      >
        {canSign ? (
          <ToggleRow
            icon={ShieldAlert}
            label="允許管理員以 root 登入"
            detail={
              state.root ? "管理員可以操作整台設備" : (rootReason ?? "管理員可以操作整台設備")
            }
            checked={state.root}
            disabled={!state.root && rootReason !== null}
            onChange={(value) => (value ? setAddingRoot(true) : setClosingRoot(true))}
          />
        ) : (
          <ValueRow
            icon={ShieldAlert}
            label="管理員以 root 登入"
            value={state.root ? "允許" : "不允許"}
          />
        )}
      </Section>

      <Section
        caption="服務"
        info="管理員用 hsulab connect service forward <服務>.<設備> --as-admin 連到已發布的服務。連到服務不給 SSH，SSH 也不給服務。"
      >
        {canSign ? (
          <ToggleRow
            icon={Boxes}
            label="允許管理員連到已發布服務"
            checked={state.forward}
            onChange={(value) =>
              signer.sign(value ? "允許管理員連到服務" : "停止管理員連到服務", {
                kind: "set-admin-forward",
                on: value,
              })
            }
          />
        ) : (
          <ValueRow
            icon={Boxes}
            label="管理員連到已發布服務"
            value={state.forward ? "允許" : "不允許"}
          />
        )}
      </Section>

      {access.can("reduce") && (sshOn || state.forward) && (
        <Section label="立即停止" footer="不需簽署。設備收到後中斷管理員的連線。">
          <ActionRow
            icon={ShieldOff}
            destructive
            label="立即停止所有管理員存取"
            busy={reducer.busy("disable_admins")}
            onClick={() => void reducer.reduce("disable_admins", "停止所有管理員存取")}
          />
        </Section>
      )}

      <ConfirmDialog
        open={addingRoot}
        onOpenChange={setAddingRoot}
        title="所有現任 Portal 管理員可用 root 操作整台設備"
        description="不限期，直到關閉。每次登入都記在「活動」。"
        confirmLabel="簽署"
        onConfirm={() => {
          setAddingRoot(false);
          signer.sign("允許管理員以 root 登入", { kind: "set-admin-root", on: true });
        }}
      />
      <ConfirmDialog
        open={closingRoot}
        onOpenChange={setClosingRoot}
        destructive
        title="關閉管理員的 root 登入？"
        description={[
          "管理員以 root 開著的連線會中斷。",
          state.accounts.length === 0 && "關閉後管理員沒有可登入的帳號。",
          rootByShare.length > 0 && `${rootByShare.join("、")} 仍可用自己的分享以 root 登入。`,
        ]
          .filter(Boolean)
          .join("")}
        confirmLabel="關閉 root"
        onConfirm={() => {
          setClosingRoot(false);
          signer.sign("關閉管理員 root", { kind: "set-admin-root", on: false });
        }}
      />
      {signer.sheet}
    </>
  );
}

/** The administrator controls, from Connect's `adminAccess` or the policy, with disable_admins folded in. */
export function adminState(
  machine: Pick<
    MachineDetail,
    "adminAccess" | "policy" | "sshd" | "policyVersion" | "appliedPolicyVersion"
  >,
  accounts: readonly string[],
  forward: boolean,
) {
  return {
    accounts: accounts.filter((name) => name !== ROOT),
    root: accounts.includes(ROOT),
    forward,
    rootLogin: machine.adminAccess?.rootLogin ?? machine.sshd?.rootLogin ?? null,
    /** The latest signed version is not confirmed by the machine yet. */
    pending:
      machine.appliedPolicyVersion !== null && machine.appliedPolicyVersion < machine.policyVersion,
  };
}

/** One summary line for 分享 › Portal 管理員. */
export function adminSummary(state: ReturnType<typeof adminState>): string {
  const parts: string[] = [];
  if (state.accounts.length || state.root) parts.push(state.root ? "SSH · root" : "SSH");
  if (state.forward) parts.push("服務");
  return parts.length ? parts.join(" · ") : "關閉";
}

function footerOf(
  machine: MachineDetail,
  sshEnabled: boolean,
  pending: boolean,
): string | undefined {
  if (!sshEnabled) return "SSH 登入已關閉，管理員也不能登入。";
  if (pending) return machine.online ? "已送出，設備尚未確認。" : "設備離線，上線後生效。";
  return undefined;
}
