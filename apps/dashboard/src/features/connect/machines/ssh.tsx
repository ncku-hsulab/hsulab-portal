import {
  BadgeCheck,
  Clock,
  ShieldCheck,
  SquareTerminal,
  TriangleAlert,
  UserRound,
  UsersRound,
} from "lucide-react";
import { Row, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import type { MachineDetail } from "../api/types";
import { useNetwork } from "../network/model";
import { ownerNetworkGrant, sshExample } from "../lib/cli-commands";
import { left, meshAddress } from "../lib/format";
import { Terminal } from "../lib/ui";
import { DocLink } from "@/features/docs/doc-link";
import { terminalBlockedReason, openTerminal, terminalHref } from "@/features/terminal/launch";
import { AutoCreateRow } from "./accounts";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { HowTheyLogIn, personState } from "./ssh-accounts";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import { sshdProblems, sshPeople } from "./ssh-people";

/**
 * SSH 與終端機, top to bottom (2026-12-09 redesign): the master switch; the terminal; 登入帳號 (the
 * auto-create switch, then who logs in as which account, and a row to the accounts hsulabd made
 * for people who no longer have access); and how to connect. Everything that depends on SSH is
 * greyed out with the reason while it is off.
 */
export function SshPage({ machine, access, nav, viewer }: MachineProps) {
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const effective = effectivePolicy(machine);
  const on = effective.sshEnabled;
  const host = meshAddress(machine.name);
  const [network] = useNetwork();
  const ssh = machine.policy?.ssh;
  const loginGrant = machine.sshLogins.find((login) => login.source === "grant");
  const mine = machine.grants.find((grant) => grant.id === loginGrant?.grantId && !grant.revokedAt);
  // The remote machine's OpenSSH decides certificate logins; this browser's computer decides
  // the VS Code setting, since Remote-SSH runs here.
  const remoteWindows = (machine.os ?? "").toLowerCase().includes("windows");
  const localWindows = browserOnWindows();
  const grant =
    machine.mine && network.status === "ready"
      ? ownerNetworkGrant(network.value, machine.id)
      : null;
  const commands =
    on &&
    machine.online &&
    !remoteWindows &&
    machine.portalCertSupported !== false &&
    effective.portalCert &&
    grant?.ssh
      ? sshExample(
          machine.name,
          machine.sshLogins
            .find((login) => login.source === "owner")
            ?.accounts.filter(
              (account) =>
                !machine.sshd?.accounts.some(
                  (entry) => entry.username === account && !entry.exists,
                ),
            ) ?? [],
        )
      : undefined;
  const people = sshPeople(machine, effective);
  const noAccount = people.filter((person) => person.accounts.length === 0).length;
  const notFound = people.filter((person) => person.presence === "missing").length;
  const problems = sshdProblems(machine);
  const back = nav.href({ name: "machine", machine: machine.name, page: "ssh" });
  const blocked = terminalBlockedReason({
    online: machine.online,
    sshEnabled: on,
    accounts: machine.sshLogin?.accounts.length ?? 0,
  });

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
      <OpenTerminal machine={machine} back={back} blocked={blocked} />

      {/* 3. 登入帳號: one section. */}
      {access.can("reduce") && ssh && on && (
        <div id="local-accounts">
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
          {mine?.expiresAt && <ValueRow icon={Clock} label="到期" value={left(mine.expiresAt)} />}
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

      {/* Local SSH also requires a signed owner-machines login. */}
      {commands && (
        <Section
          caption="從我的其他機器登入"
          info={
            <>
              hsulab connect ssh setup 把連線設定寫進 ~/.ssh/config，重複執行不會改變。VS Code 用
              Remote-SSH 連到 {host}
              {localWindows ? "，並把這台 Windows 的 remote.SSH.useLocalServer 設為 false。" : "。"}
            </>
          }
          footer="兩台電腦都要加入 Mesh，登入帳號也要在這台機器的 Mesh 授權內。"
        >
          <Terminal lines={commands} copy={commands.join("\n")} />
        </Section>
      )}
      {signer.sheet}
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
}: {
  machine: MachineDetail;
  back: string;
  blocked: string | null;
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

/** Whether this browser runs on Windows (where VS Code Remote-SSH needs useLocalServer off). */
function browserOnWindows(): boolean {
  if (typeof navigator === "undefined") return false;
  const hinted = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
    ?.platform;
  return /windows|win32|win64/i.test(hinted || navigator.platform || navigator.userAgent);
}
