import { useEffect } from "react";
import {
  AppWindow,
  BadgeCheck,
  Clock,
  SquareTerminal,
  TriangleAlert,
  UserRound,
} from "lucide-react";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { ActionRow, Row, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { left, sshAddress } from "../lib/format";
import { Terminal } from "../lib/ui";
import { LocalAccounts } from "./accounts";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import { presenceWord, SshAccounts } from "./ssh-accounts";
import { accountPresence, sshdProblems } from "./ssh-people";
import { DocLink } from "@/features/docs/doc-link";
import { openTerminalHere, openTerminalWindow, terminalHref } from "@/features/terminal/launch";

/** SSH (proposal §2.5): how to connect, and (owner) how logins work. */
export function SshPage({ machine, role, nav }: MachineProps) {
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const effective = effectivePolicy(machine);
  const host = sshAddress(machine.name);
  const ssh = machine.policy?.ssh;
  const mine = machine.grants.find(
    (grant) => !grant.revokedAt && grant.permissions.includes("SSH"),
  );
  // The remote machine's OpenSSH decides certificate logins; this browser's computer decides
  // the VS Code setting, since Remote-SSH runs here.
  const remoteWindows = (machine.os ?? "").toLowerCase().includes("windows");
  const localWindows = browserOnWindows();
  // The old 本機帳號 address (…/accounts) is SSH now: scroll to its section, and show the new address.
  useEffect(() => {
    if (!/\/accounts\/?$/.test(window.location.pathname)) return;
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname.replace(/\/accounts\/?$/, "/ssh") + "#local-accounts",
    );
    document.getElementById("local-accounts")?.scrollIntoView({ block: "start" });
  }, []);
  return (
    <>
      <MachineHeader title="SSH 與終端機" />
      {/* Something to do on the machine (DESIGN.md §6, level 3): one row, what and where. */}
      {effective.sshEnabled && sshdProblems(machine).length > 0 && (
        <Section label="需要處理">
          {sshdProblems(machine).map((problem) => (
            <Row
              key={problem.title}
              leading={<TriangleAlert className="size-5 text-warning" aria-hidden />}
              label={problem.title}
              detail={problem.fix}
            />
          ))}
        </Section>
      )}
      {effective.sshEnabled && (machine.sshLogin?.accounts.length ?? 0) > 0 && (
        <OpenTerminal
          machine={machine}
          back={nav.href({ name: "machine", machine: machine.name, page: "ssh" })}
        />
      )}
      <Section
        caption="連線方式"
        info={
          <>
            hsulab ssh setup 把連線設定寫進 ~/.ssh/config，重複執行不會改變。VS Code 用 Remote-SSH
            連到 {host}
            {localWindows ? "，並把這台 Windows 的 remote.SSH.useLocalServer 設為 false。" : "。"}
          </>
        }
        footer="每台電腦設定一次，之後直接 ssh。"
      >
        <Terminal
          lines={["hsulab ssh setup", `ssh ${host}`]}
          copy={`hsulab ssh setup\nssh ${host}`}
        />
      </Section>
      {role.grantee && mine && (
        <Section label="我的存取">
          <MyLogin machine={machine} granted={mine.sshAccounts} />
          {mine.expiresAt && <ValueRow icon={Clock} label="到期" value={left(mine.expiresAt)} />}
        </Section>
      )}

      {role.manage && ssh && (
        <>
          {/* One column of groups (2026-12-07): the switch, how people log in, then who logs in
              as which local account. The how and why sit behind ⓘ. */}
          <Section label="SSH">
            <ToggleRow
              icon={SquareTerminal}
              label="允許用 SSH 連到這台機器"
              info={
                <>
                  SSH 經 HsuLab Connect 中繼加密轉送，機器不需公開
                  IP，也不開放連入的連接埠。開啟要用 Passkey 簽署，關閉立即生效並中斷進行中的連線。{" "}
                  <DocLink topic="connect-signing" section="mechanism" variant="info" />
                </>
              }
              detail={
                !effective.sshEnabled && !role.sign
                  ? "只有擁有者或簽署者可以開啟"
                  : effective.sshEnabled
                    ? "經由 HsuLab Connect，不需公開 IP"
                    : "沒有人能透過 Connect 連 SSH"
              }
              checked={effective.sshEnabled}
              busy={reducer.busy("disable_ssh")}
              disabled={!effective.sshEnabled && !role.sign}
              onChange={(value) =>
                value
                  ? signer.sign("開啟 SSH", { kind: "set-ssh", enabled: true })
                  : void reducer.reduce("disable_ssh", `${machine.name} 的 SSH 已關閉`)
              }
            />
          </Section>
          <Section caption="登入方式" footer="你自己的金鑰和密碼照常可用。">
            {machine.portalCertSupported === false || remoteWindows ? (
              <ValueRow
                icon={BadgeCheck}
                label="用 HsuLab 帳號登入"
                value="Windows 不支援"
                tone="muted"
              />
            ) : (
              <ToggleRow
                icon={BadgeCheck}
                label="用 HsuLab 帳號登入"
                info="hsulab ssh 向入口取得 8 小時有效的 SSH 憑證並自動更新；這台機器信任入口簽發的憑證，所以不用密碼或金鑰。開啟要簽署，關閉立即生效。"
                detail={
                  !effective.portalCert && !role.sign
                    ? "只有擁有者或簽署者可以開啟"
                    : effective.portalCert
                      ? "有權限的人用 hsulab ssh 免密碼登入"
                      : "只能用各自的金鑰或密碼登入"
                }
                checked={effective.portalCert}
                busy={reducer.busy("disable_portal_cert")}
                disabled={!effective.portalCert && !role.sign}
                onChange={(value) =>
                  value
                    ? signer.sign("開啟 HsuLab 帳號登入", {
                        kind: "set-portal-cert",
                        enabled: true,
                      })
                    : void reducer.reduce("disable_portal_cert", "HsuLab 帳號登入已關閉")
                }
              />
            )}
          </Section>
          {effective.portalCert && (
            <SshAccounts
              machine={machine}
              role={role}
              effective={effective}
              signer={signer}
              reducer={reducer}
            />
          )}
          <LocalAccounts machine={machine} role={role} />
        </>
      )}
      {signer.sheet}
    </>
  );
}

/**
 * The web terminal (PROTOCOL.md 12.8): its own document, opened in this tab (full screen on a
 * phone) or, on a desktop, in a pop-out window. A page load, not an in-app route: the terminal
 * runs under its own CSP.
 */
function OpenTerminal({ machine, back }: { machine: MachineDetail; back: string }) {
  const desktop = useMediaQuery("(pointer: fine) and (min-width: 1024px)");
  const href = terminalHref(machine.name, back);
  const offline = !machine.online;
  return (
    <Section label="終端機">
      <Row
        icon={SquareTerminal}
        label="開啟終端機"
        action
        href={href}
        disabled={offline}
        value={offline ? "離線" : undefined}
        onNavigate={() => openTerminalHere(machine.name, back)}
      />
      {desktop && (
        <ActionRow
          icon={AppWindow}
          label="在新視窗開啟"
          disabled={offline}
          onClick={() => openTerminalWindow(machine.name, back)}
        />
      )}
    </Section>
  );
}

/** The caller's own login account (`sshLogin`), with whether it exists on the machine. */
function MyLogin({ machine, granted }: { machine: MachineDetail; granted: string[] }) {
  const login = machine.sshLogin;
  // Connect before 2026-12-07 has no sshLogin: the grant's accounts are the best we know.
  const accounts = login?.accounts ?? granted;
  const missing = accounts.some((name) => accountPresence(machine, name) === "missing");
  return (
    <ValueRow
      icon={UserRound}
      label="本機帳號"
      info="用 hsulab ssh 登入時，你以這個帳號進入這台機器。"
      value={accounts.length ? accounts.join("、") : "不能登入"}
      mono={accounts.length > 0}
      detail={
        missing
          ? presenceWord.missing
          : login?.sameNameDefault && accounts.length
            ? "預設：與你的 HsuLab 帳號同名"
            : undefined
      }
      tone={missing ? "warn" : accounts.length ? "default" : "muted"}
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
