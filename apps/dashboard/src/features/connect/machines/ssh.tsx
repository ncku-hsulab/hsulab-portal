import {
  AppWindow,
  BadgeCheck,
  Clock,
  SquareTerminal,
  TriangleAlert,
  UserRound,
  UsersRound,
} from "lucide-react";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { ActionRow, Row, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import type { MachineDetail } from "../api/types";
import { left, sshAddress } from "../lib/format";
import { Terminal } from "../lib/ui";
import { DocLink } from "@/features/docs/doc-link";
import {
  terminalBlockedReason,
  openTerminalHere,
  openTerminalWindow,
  terminalHref,
} from "@/features/terminal/launch";
import { AutoCreateRow } from "./accounts";
import { MachineHeader, type MachineProps } from "./machine-screen";
import { usePolicySigner } from "./policy-signer";
import { effectivePolicy, useReductions } from "./reductions";
import { sshdProblems, sshPeople } from "./ssh-people";

/**
 * SSH 與終端機, top to bottom (2026-12-09 redesign): the master switch; the terminal; 登入帳號 (the
 * auto-create switch, then who logs in as which account, and a row to the accounts hsulabd made
 * for people who no longer have access); and how to connect. Everything that depends on SSH is
 * greyed out with the reason while it is off.
 */
export function SshPage({ machine, role, nav }: MachineProps) {
  const signer = usePolicySigner(machine);
  const reducer = useReductions(machine);
  const effective = effectivePolicy(machine);
  const on = effective.sshEnabled;
  const host = sshAddress(machine.name);
  const ssh = machine.policy?.ssh;
  const mine = machine.grants.find(
    (grant) => !grant.revokedAt && grant.permissions.includes("SSH"),
  );
  // The remote machine's OpenSSH decides certificate logins; this browser's computer decides
  // the VS Code setting, since Remote-SSH runs here.
  const remoteWindows = (machine.os ?? "").toLowerCase().includes("windows");
  const localWindows = browserOnWindows();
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
        {role.manage && ssh ? (
          <ToggleRow
            icon={SquareTerminal}
            label="SSH 登入"
            info={
              <>
                SSH 經 HsuLab Connect 中繼加密轉送，機器不需公開 IP，也不開放連入的連接埠。開啟要用
                Passkey 簽署，關閉立即生效並中斷進行中的連線。{" "}
                <DocLink topic="connect-signing" section="mechanism" variant="info" />
              </>
            }
            detail={
              !on && !role.sign
                ? "只有擁有者或簽署者可以開啟"
                : on
                  ? "經由 HsuLab Connect，不需公開 IP"
                  : "沒有人能透過 Connect 連 SSH"
            }
            checked={on}
            busy={reducer.busy("disable_ssh")}
            disabled={!on && !role.sign}
            onChange={(value) =>
              value
                ? signer.sign("開啟 SSH", { kind: "set-ssh", enabled: true })
                : void reducer.reduce("disable_ssh", `${machine.name} 的 SSH 已關閉`)
            }
          />
        ) : (
          <ValueRow icon={SquareTerminal} label="SSH 登入" value={on ? "已開啟" : "已關閉"} />
        )}
      </Section>

      {on && problems.length > 0 && (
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
      {role.manage && ssh && on && (
        <div id="local-accounts">
          <Section
            caption="登入帳號"
            info="每個人用 hsulab ssh 登入時，以右邊的本機帳號進入這台機器。找不到：機器上沒有這個帳號；未回報：機器還沒回報（離線或 hsulabd 較舊）。新增或更換要簽署，移除立即生效。"
          >
            <PortalCertRow
              machine={machine}
              role={role}
              effective={effective}
              signer={signer}
              reducer={reducer}
              remoteWindows={remoteWindows}
            />
            <AutoCreateRow machine={machine} role={role} signer={signer} reducer={reducer} />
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

      {/* The grantee's own login (not for managers, who see every person above). */}
      {role.grantee && mine && on && (
        <Section label="我的存取">
          <MyLogin machine={machine} granted={mine.sshAccounts} />
          {mine.expiresAt && <ValueRow icon={Clock} label="到期" value={left(mine.expiresAt)} />}
        </Section>
      )}

      {/* 4. How to connect, last. */}
      {on && (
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
      )}
      {signer.sheet}
    </>
  );
}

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
  const desktop = useMediaQuery("(pointer: fine) and (min-width: 1024px)");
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
        onNavigate={blocked ? undefined : () => openTerminalHere(machine.name, back)}
      />
      {desktop && (
        <ActionRow
          icon={AppWindow}
          label="在新視窗開啟"
          disabled={Boolean(blocked)}
          onClick={() => openTerminalWindow(machine.name, back)}
        />
      )}
    </Section>
  );
}

/** 用 HsuLab 帳號登入: whether the certificate logins are on (a signed setting). */
function PortalCertRow({
  machine,
  role,
  effective,
  signer,
  reducer,
  remoteWindows,
}: Pick<MachineProps, "machine" | "role"> & {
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
      info="hsulab ssh 向入口取得 8 小時有效的 SSH 憑證並自動更新；這台機器信任入口簽發的憑證，所以不用密碼或金鑰。你自己的金鑰和密碼照常可用。開啟要簽署，關閉立即生效。"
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
          ? signer.sign("開啟 HsuLab 帳號登入", { kind: "set-portal-cert", enabled: true })
          : void reducer.reduce("disable_portal_cert", "HsuLab 帳號登入已關閉")
      }
    />
  );
}

/** The caller's own login account (`sshLogin`), with whether it exists on the machine. */
function MyLogin({ machine, granted }: { machine: MachineDetail; granted: string[] }) {
  const login = machine.sshLogin;
  // Connect before 2026-12-07 has no sshLogin: the grant's accounts are the best we know.
  const accounts = login?.accounts ?? granted;
  const missing = accounts.some((name) => missingAccount(machine, name));
  return (
    <ValueRow
      icon={UserRound}
      label="本機帳號"
      info="用 hsulab ssh 登入時，你以這個帳號進入這台機器。"
      value={accounts.length ? accounts.join("、") : "不能登入"}
      mono={accounts.length > 0}
      detail={
        missing
          ? "找不到"
          : login?.sameNameDefault && accounts.length
            ? "預設：與你的 HsuLab 帳號同名"
            : undefined
      }
      tone={missing ? "warn" : accounts.length ? "default" : "muted"}
    />
  );
}

function missingAccount(machine: MachineDetail, name: string) {
  return sshPeople(machine, effectivePolicy(machine)).some((person) =>
    person.missing.includes(name),
  );
}

/** Whether this browser runs on Windows (where VS Code Remote-SSH needs useLocalServer off). */
function browserOnWindows(): boolean {
  if (typeof navigator === "undefined") return false;
  const hinted = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
    ?.platform;
  return /windows|win32|win64/i.test(hinted || navigator.platform || navigator.userAgent);
}
