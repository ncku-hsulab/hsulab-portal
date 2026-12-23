import {
  BadgeCheck,
  KeyRound,
  ShieldCheck,
  SquareTerminal,
  TriangleAlert,
  UserRound,
  UsersRound,
} from "lucide-react";
import { ActionRow, Row, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import type { ReactNode } from "react";
import type { MachineDetail } from "../api/types";
import { isLiveGrant } from "../lib/format";
import { sshDraft } from "../requests/draft";
import { useRequestSheet } from "../requests/request-sheet";
import { DocLink } from "@/features/docs/doc-link";
import { openTerminal, terminalHref } from "@/features/terminal/launch";
import { AutoCreateRow } from "./accounts";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { HowTheyLogIn, personState } from "./ssh-accounts";
import { myGrants, ShareEnd } from "./my-access";
import { SshConnect } from "./ssh-connect";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import type { AccessEdit } from "./access-sign";
import { canSignMesh, useMesh } from "./mesh-read";
import { ingressChoices, terminalAccounts } from "./mesh-rules";
import { myTerminalEdit, terminalEdit } from "./share";
import { sshdProblems, sshPeople } from "./ssh-people";
import { useTerminalBlock } from "./terminal-access";
import { useAccessEdit } from "./use-sharing";

/**
 * SSH 與終端機, top to bottom (2026-12-09 redesign): the master switch; the terminal; 登入帳號 (the
 * auto-create switch, then who logs in as which account, and a row to the accounts hsulabd made
 * for people who no longer have access); and how to connect from a computer. Everything that depends on SSH is
 * greyed out with the reason while it is off.
 */
export function SshPage(props: MachineProps) {
  const { machine, access, nav, viewer } = props;
  const request = useRequestSheet((sent) => nav.go({ name: "request", id: sent.id }));
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const effective = effectivePolicy(machine);
  const on = effective.sshEnabled;
  const ssh = machine.policy?.ssh;
  // Each share that lets the viewer log in, an extension for one computer included.
  const ending = myGrants(machine, viewer).filter(
    (grant) => grant.expiresAt && grant.permissions.includes("SSH"),
  );
  // The remote machine's OpenSSH decides certificate logins.
  const remoteWindows = (machine.os ?? "").toLowerCase().includes("windows");
  const people = sshPeople(machine, effective);
  const noAccount = people.filter((person) => person.accounts.length === 0).length;
  const notFound = people.filter((person) => person.presence === "missing").length;
  const problems = sshdProblems(machine);
  const back = nav.href({ name: "machine", machine: machine.name, page: "ssh" });
  const { reason: blocked, notAllowed } = useTerminalBlock(machine);
  const editing = useAccessEdit(machine);
  const signs = access.can("sign") && canSignMesh(machine);
  const allowing = notAllowed && signs ? allowMyTerminal(machine, viewer.id) : null;

  return (
    <>
      <MachineHeader title="SSH 與終端機" />
      {/* 1. The master switch: a setting, so it is the first row, not a title-row action. */}
      <Section label="SSH" footer="讓有權限的人用 HsuLab 帳號登入這台機器。">
        {access.can("reduce") && ssh ? (
          <ToggleRow
            icon={SquareTerminal}
            label="SSH 登入"
            info={
              <>
                透過 Connect 加密連線，機器不需公開 IP。開啟需要
                Passkey，關閉後機器收到通知就會中斷連線。{" "}
                <DocLink topic="connect-signing" section="mechanism" variant="info" />
              </>
            }
            detail={
              !on && !access.can("sign")
                ? "只有擁有者或簽署者可以開啟"
                : on
                  ? "經由 HsuLab Connect，不需公開 IP"
                  : "沒有人能透過 Connect 連 SSH"
            }
            checked={on}
            busy={reducer.busy("disable_ssh")}
            disabled={!on && !access.can("sign")}
            onChange={(value) =>
              value
                ? signer.sign("開啟 SSH", { kind: "set-ssh", enabled: true })
                : void reducer.reduce("disable_ssh", `關閉 ${machine.name} 的 SSH`)
            }
          />
        ) : (
          <ValueRow icon={SquareTerminal} label="SSH 登入" value={on ? "已開啟" : "已關閉"} />
        )}
      </Section>

      {access.can("reduce") && on && problems.length > 0 && (
        <Section label="需要處理">
          {problems.map((problem) => (
            <Row
              key={problem.title}
              leading={<TriangleAlert className="size-5 text-warning" aria-hidden />}
              label={problem.title}
              detail={problem.fix}
            />
          ))}
        </Section>
      )}

      {/* 2. 終端機: greyed out, with the reason, while SSH cannot be used. */}
      <OpenTerminal
        machine={machine}
        back={back}
        blocked={blocked}
        // A member who may not log in yet asks for it here. Already allowed but without an
        // account is the owner's to fix: Connect would refuse the request.
        onRequest={
          on && !access.can("reduce") && !machine.permissions.includes("SSH")
            ? () => request.ask(machine, sshDraft())
            : undefined
        }
        fix={
          notAllowed &&
          (signs ? (
            <ActionRow
              icon={KeyRound}
              label={allowing ? "允許" : "允許管理員 SSH"}
              detail={
                allowing ? `以 ${machine.sshLogin?.accounts.join("、")} 開啟終端機` : undefined
              }
              onClick={() =>
                allowing
                  ? editing.start({ title: "允許終端機", edit: () => allowing })
                  : nav.go({ name: "machine", machine: machine.name, page: "admins" })
              }
            />
          ) : (
            <ValueRow
              label={`請${machine.kind === "LAB" ? "管理員" : "擁有者"}允許`}
              tone="muted"
            />
          ))
        }
      />
      {signs && on && effective.portalCert && (
        <TerminalAccounts machine={machine} start={editing.start} />
      )}

      {/* 3. 登入帳號: one section. */}
      {access.can("reduce") && ssh && on && (
        <div id="local-accounts" className="mb-6">
          <Section
            caption="登入帳號"
            info="請指定每位成員可登入的本機帳號。新增或更換需要簽署，移除不需要。"
          >
            <PortalCertRow
              machine={machine}
              access={access}
              effective={effective}
              signer={signer}
              reducer={reducer}
              remoteWindows={remoteWindows}
            />
            <AutoCreateRow machine={machine} access={access} signer={signer} reducer={reducer} />
            {effective.portalCert && (
              <Row
                icon={UsersRound}
                label="可登入的人"
                value={`${people.length} 人`}
                detail={
                  notFound || noAccount ? (
                    <span className="text-warning">
                      {[
                        notFound ? `${notFound} 個帳號找不到` : "",
                        noAccount ? `${noAccount} 人不能登入` : "",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  ) : undefined
                }
                chevron
                onClick={() => nav.go({ name: "machine", machine: machine.name, page: "people" })}
              />
            )}
          </Section>
        </div>
      )}

      {/* A member sees only their own login, never the people list (managers see every person above). */}
      {!access.can("reduce") && on && (
        <Section
          caption="你的登入"
          footer={`要更改請找擁有者（${machine.ownerName ?? "擁有者"}）。`}
        >
          <MyLogin machine={machine} viewer={viewer} />
          {ending.map((grant) => (
            <ShareEnd
              key={grant.id}
              machine={machine}
              grant={grant}
              label="到期"
              ask={request.ask}
            />
          ))}
        </Section>
      )}

      {/* Each source of the viewer's own logins on its own row (PROTOCOL.md 12.28): an administrator who also holds a
          share sees both, and which account each gives. */}
      {on &&
        (machine.sshLogins.length > 1 || machine.sshLogins.some((s) => s.source === "admin")) && (
          <Section
            caption="你的登入方式"
            info="憑證依擁有者、分享、管理員的順序核對帳號。使用管理員權限登入會記在「活動」。"
          >
            {machine.sshLogins.map((login) => (
              <ValueRow
                key={`${login.source}:${login.grantId}`}
                icon={login.source === "admin" ? ShieldCheck : UserRound}
                label={sourceWords[login.source]}
                value={login.accounts.length ? login.accounts.join("、") : "沒有帳號"}
                mono={login.accounts.length > 0}
                tone={login.accounts.length ? "default" : "muted"}
              />
            ))}
          </Section>
        )}

      {on && <SshConnect {...props} signer={signer} />}
      {request.sheet}
      {signer.sheet}
      {editing.sheet}
    </>
  );
}

const sourceWords = { owner: "擁有者", grant: "分享", admin: "Portal 管理員" } as const;

/**
 * The web terminal (PROTOCOL.md 12.8): its own document, opened in this tab (full screen on a
 * phone) or, on a desktop, in a pop-out window. Greyed out with the reason while `blocked`.
 */
function OpenTerminal({
  machine,
  back,
  blocked,
  onRequest,
  fix,
}: {
  machine: MachineDetail;
  back: string;
  blocked: string | null;
  onRequest?: () => void;
  /** What lets the account in, or who it waits for. */
  fix?: ReactNode;
}) {
  const href = terminalHref(machine.name, back);
  return (
    <Section label="終端機">
      <Row
        icon={SquareTerminal}
        label="開啟終端機"
        action={!blocked}
        href={blocked ? undefined : href}
        disabled={Boolean(blocked)}
        value={blocked ?? undefined}
        // A desktop opens its own window (one per machine); a phone or the app stays here.
        onNavigate={blocked ? undefined : () => openTerminal(machine.name, back)}
      />
      {fix}
      {onRequest && <ActionRow icon={KeyRound} label="請求 SSH" onClick={onRequest} />}
    </Section>
  );
}

/**
 * The way to let the viewer's own login into the terminal. Null when Connect takes none of theirs:
 * a lab machine's signer who neither owns it nor has a share gets in as an administrator.
 */
function allowMyTerminal(machine: MachineDetail, viewerId: string): AccessEdit | null {
  const accounts = machine.sshLogin?.accounts ?? [];
  const given = accounts.every((account) =>
    effectivePolicy(machine).adminsAccounts.includes(account),
  );
  const theirs =
    machine.ownerUserId === viewerId ||
    machine.grants.some(
      (grant) =>
        isLiveGrant(grant, Date.now()) &&
        !grant.deviceKeyId &&
        grant.grantee.id === viewerId &&
        grant.permissions.includes("SSH"),
    );
  return given || theirs ? myTerminalEdit(viewerId, accounts, { given }) : null;
}

/** The accounts the web terminal may use, one switch each; turning one on or off is signed. */
function TerminalAccounts({
  machine,
  start,
}: {
  machine: MachineDetail;
  start: ReturnType<typeof useAccessEdit>["start"];
}) {
  const [mesh] = useMesh(machine);
  const state = mesh.status === "ready" ? mesh.value : null;
  if (!state?.joined) return null;
  const allowed = terminalAccounts(state.grants);
  const options = [...new Set([...allowed, ...ingressChoices(machine).accounts])].sort();
  if (!options.length) return null;
  return (
    <Section
      caption="終端機帳號"
      info="網頁終端機只能用這裡開啟的帳號登入，而且只限原本就能用該帳號的人。"
    >
      {options.map((account) => (
        <ToggleRow
          key={account}
          label={<span className="font-mono">{account}</span>}
          checked={allowed.includes(account)}
          onChange={(value) =>
            start({
              title: value ? `允許終端機使用 ${account}` : `停止終端機使用 ${account}`,
              edit: () => terminalEdit([account], value),
            })
          }
        />
      ))}
    </Section>
  );
}

/** 用 HsuLab 帳號登入: whether the certificate logins are on (a signed setting). */
function PortalCertRow({
  machine,
  access,
  effective,
  signer,
  reducer,
  remoteWindows,
}: Pick<MachineProps, "machine" | "access"> & {
  effective: ReturnType<typeof effectivePolicy>;
  signer: ReturnType<typeof usePolicySigner>;
  reducer: ReturnType<typeof useReductions>;
  remoteWindows: boolean;
}) {
  if (machine.portalCertSupported === false || remoteWindows)
    return (
      <ValueRow icon={BadgeCheck} label="用 HsuLab 帳號登入" value="Windows 不支援" tone="muted" />
    );
  return (
    <ToggleRow
      icon={BadgeCheck}
      label="用 HsuLab 帳號登入"
      info="透過 Connect 登入需要 SSH 憑證和指定的本機帳號。憑證最長有效 1 小時。區網原有的 SSH 登入方式不受影響。"
      detail={
        !effective.portalCert && !access.can("sign")
          ? "只有擁有者或簽署者可以開啟"
          : effective.portalCert
            ? "使用 HsuLab 簽發的 SSH 憑證"
            : "未開放 Connect 憑證登入"
      }
      checked={effective.portalCert}
      busy={reducer.busy("disable_portal_cert")}
      disabled={!effective.portalCert && !access.can("sign")}
      onChange={(value) =>
        value
          ? signer.sign("開啟 HsuLab 帳號登入", { kind: "set-portal-cert", enabled: true })
          : void reducer.reduce("disable_portal_cert", "關閉 HsuLab 帳號登入")
      }
    />
  );
}

/**
 * A member's own login (「你的登入」): the same sentence the people list gives each person, so a
 * member reads the same thing the manager sees for them. Only the viewer's row, never the list.
 */
function MyLogin({ machine, viewer }: Pick<MachineProps, "machine" | "viewer">) {
  const person = sshPeople(machine, effectivePolicy(machine)).find(
    (item) => item.userId === viewer.id,
  );
  const account = person?.accounts[0];
  const name = person?.username || viewer.username;
  const state = personState(person?.presence ?? null, account, false);
  return (
    <Row
      icon={UserRound}
      label={name}
      detail={
        <HowTheyLogIn
          account={account}
          sameName={account === name}
          state={state}
          homeBytes={null}
        />
      }
      trailing={state.pill ? <StatusBadge label={state.pill} tone={state.tone} /> : undefined}
    />
  );
}
