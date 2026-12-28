import { ArrowRight } from "lucide-react";
import { displayCode } from "@/features/auth/components/otp-code";
import { useEffect, useState, type FormEvent } from "react";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Section, ToggleRow } from "@ncku-hsulab/ui/list";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { OtpInput } from "@/features/auth/components/otp-input";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { ConnectNav, Viewer } from "../connect-page";
import { InstallSection } from "@/features/cli/install-section";
import { install, useThisPlatform, type Platform } from "@/features/cli/session";
import { cliCommands, copyable } from "../lib/cli-commands";
import { Terminal } from "../lib/ui";
import { DocLink } from "@/features/docs/doc-link";

export function enrollmentCommand(
  platform: Platform,
  personal: boolean,
  installed: boolean,
  ssh = true,
) {
  const command = !personal
    ? cliCommands.addHere
    : platform === "unix" && !ssh
      ? cliCommands.addOutbound
      : cliCommands.addPersonal;
  if (installed) return command;
  const args = command.slice("hsulab ".length);
  return platform === "windows"
    ? `${install.windows.command}; if ($?) { & "$env:LOCALAPPDATA\\Programs\\hsulab\\hsulab.exe" ${args} }`
    : `(set -o pipefail && ${install.unix.command}) && "$HOME/.local/bin/hsulab" ${args}`;
}

export const CODE_LENGTH = 10;

/** 加入機器 (proposal §2.10): every enrollment method, one at a time, so nobody has to remember CLI flags. */
export function AddMachinePage({ viewer, nav }: { viewer: Viewer; nav: ConnectNav }) {
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        title="加入機器"
        info={
          <>
            機器加入後只接受你簽署的設定。 <DocLink topic="connect-machines" variant="info" />
          </>
        }
      />
      <AddMachineBody
        isAdmin={viewer.isAdmin}
        onCode={(code) => nav.go({ name: "enroll", code })}
      />
    </>
  );
}

/** Windows cannot ask for the rights by itself. */
const elevated = "用系統管理員身分開啟 PowerShell 執行";

/**
 * The ways to add a machine and the code field, without a page around it: the Connect page
 * and the 自架服務 create flow (which adds a machine without leaving the flow) both use it.
 */
export function AddMachineBody({
  isAdmin,
  onCode,
  form = true,
  onTyping,
}: {
  isAdmin: boolean;
  /** The code typed, as `ABCDE-FGHJK`. */
  onCode: (code: string) => void;
  /** Inside another form (a create flow): the code field submits with its own button only. */
  form?: boolean;
  /** Whether a code is typed here, for a surrounding flow that asks before dropping input. */
  onTyping?: (typing: boolean) => void;
}) {
  const [code, setCode] = useState("");
  const typing = code !== "";
  useEffect(() => {
    onTyping?.(typing);
    return () => onTyping?.(false);
  }, [onTyping, typing]);
  const [personal, setPersonal] = useState(true);
  const [ssh, setSsh] = useState(true);
  const [installed, setInstalled] = useState(false);
  // The machine is usually another device than this one, so its system is asked, not detected.
  const [machinePlatform, setMachinePlatform] = useState<Platform>("unix");
  const here = useThisPlatform();
  const [chosenHere, setChosenHere] = useState<Platform | null>(null);
  const command = enrollmentCommand(machinePlatform, personal, installed, ssh);

  // One way at a time (2026-12-04): the switch says which, the details are behind ⓘ.
  const [how, setHow] = useState<"ssh" | "code" | "batch">("code");
  const ways = [
    { value: "code", label: "在機器上" },
    { value: "ssh", label: "從電腦" },
    ...(isAdmin ? [{ value: "batch", label: "批次" }] : []),
  ] as { value: "ssh" | "code" | "batch"; label: string }[];
  return (
    <>
      <div className="mb-4 sm:px-4" data-tour="enroll-ways">
        <Segmented label="加入方式" value={how} options={ways} onChange={setHow} />
      </div>
      <div data-tour="enroll-panel">
        {how === "ssh" && (
          <>
            <InstallSection
              step={1}
              where="在你的電腦上執行；"
              platform={chosenHere ?? here}
              onPlatform={setChosenHere}
            />
            <Section
              caption="2 · 用 SSH 加入機器"
              info={
                <>
                  經 SSH 在機器上安裝
                  hsulabd，並由你的電腦簽署加入。第一次執行時，會請你登入並授權這台電腦。{" "}
                  <DocLink topic="connect-machines" section="methods" variant="info" />
                </>
              }
              footer="在你的電腦上執行。"
            >
              <Terminal lines={[cliCommands.addOverSsh]} copy={cliCommands.addOverSsh} />
            </Section>
          </>
        )}
        {how === "batch" && (
          <>
            <InstallSection
              step={1}
              where="你的電腦和每台機器都要安裝；"
              platform={machinePlatform}
              onPlatform={setMachinePlatform}
            />
            <Section
              caption="2 · 在你的電腦簽署權杖"
              info="用 --count 與 --expires 調整台數與期限（最長 168h）。"
              footer="權杖只顯示一次。"
            >
              <Terminal lines={[cliCommands.joinToken]} copy={cliCommands.joinToken} />
            </Section>
            <Section
              caption="3 · 在每台機器上加入"
              info="機器會以實驗室機器加入。"
              footer={`把 <token> 換成權杖${machinePlatform === "windows" ? `，${elevated}` : ""}。`}
            >
              <Terminal
                lines={[cliCommands.joinWithToken]}
                copy={copyable(cliCommands.joinWithToken)}
              />
            </Section>
          </>
        )}
        {how === "code" && (
          <>
            <Section
              caption="這台機器"
              footer={
                personal
                  ? "只在你信任的個人電腦開啟。"
                  : "在其他裝置核准，這台機器不會保留新的 CLI 登入。"
              }
            >
              <ToggleRow
                label="個人模式"
                detail={
                  personal ? "登入 HsuLab，允許這台電腦管理其他機器。" : "只加入機器，不登入帳號。"
                }
                checked={personal}
                onChange={setPersonal}
                info="開啟後，核准的裝置可用你的身分簽署變更。關閉後改用代碼加入，不會登出原有帳號。"
              />
              {personal && machinePlatform === "unix" && (
                <ToggleRow
                  label="允許 SSH 登入"
                  detail={
                    ssh ? "使用目前的本機帳號，找不到時會請你選擇。" : "只設定連出，不開放登入。"
                  }
                  checked={ssh}
                  onChange={setSsh}
                  info="允許同帳號下目前及未來的個人機器連入。需要本機 OpenSSH 服務。"
                />
              )}
              <ToggleRow
                label="已安裝 hsulab"
                checked={installed}
                onChange={setInstalled}
                info="請使用最新版。已加入的機器不必重複註冊。"
              />
            </Section>
            <Section
              caption={installed ? "加入機器" : "安裝並加入"}
              action={
                <Segmented
                  size="sm"
                  label="系統"
                  value={machinePlatform}
                  options={[
                    { value: "unix", label: install.unix.label },
                    { value: "windows", label: install.windows.label },
                  ]}
                  onChange={setMachinePlatform}
                />
              }
              footer={
                machinePlatform === "windows"
                  ? elevated + "。"
                  : "以日常使用的本機帳號在 Bash 或 Zsh 執行。"
              }
            >
              <Terminal key={command} lines={[command]} copy={command} />
            </Section>
            {personal ? (
              <p role="status" className="mb-6 px-4 text-[13px] text-muted-foreground">
                {machinePlatform === "windows"
                  ? "核准後自動加入 Mesh 並設定 SSH 用戶端。Windows 僅支援連出。"
                  : ssh
                    ? "加入 Mesh 後，你目前及未來的個人機器都能使用此帳號連入。"
                    : "核准後自動加入 Mesh 並設定 SSH 用戶端。"}
              </p>
            ) : (
              <EnrollmentCodeForm form={form} onCode={onCode} code={code} setCode={setCode} />
            )}
          </>
        )}
      </div>
    </>
  );
}

export function EnrollmentCodeForm({
  form,
  onCode,
  code,
  setCode,
}: {
  form: boolean;
  onCode: (value: string) => void;
  code: string;
  setCode: (value: string) => void;
}) {
  const [error, setError] = useState("");
  function go() {
    if (code.length !== CODE_LENGTH) return setError("代碼是 10 個英數字，例如 ABCDE-FGHJK。");
    onCode(displayCode(code));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    go();
  }

  const Wrapper = form ? "form" : "div";
  return (
    <div className="mb-6">
      <Wrapper
        {...(form
          ? { onSubmit: submit, noValidate: true }
          : {
              // Enter continues with the code, never the surrounding form's 下一步.
              onKeyDown: (event: React.KeyboardEvent) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                go();
              },
            })}
        className="max-w-md sm:px-4"
      >
        <label
          htmlFor="enroll-code"
          className="mb-2 block px-4 text-[13px] text-muted-foreground sm:px-0"
        >
          輸入機器顯示的代碼
        </label>
        <OtpInput
          id="enroll-code"
          value={code}
          onChange={(value) => {
            setCode(value);
            setError("");
          }}
          length={CODE_LENGTH}
          kind="alphanumeric"
          invalid={Boolean(error)}
          name="enrollment-code"
          label="10 個英數字的加入代碼"
        />
        <p
          className={cn(
            "mt-2 min-h-5 px-4 text-[13px] sm:px-0",
            error ? "text-destructive" : "text-muted-foreground",
          )}
        >
          {error || "裝置代碼: ABCDE-FGHJK"}
        </p>
        <button
          type={form ? "submit" : "button"}
          onClick={form ? undefined : go}
          disabled={code.length !== CODE_LENGTH}
          className="mt-3 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full bg-primary text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-inset focus-on-fill disabled:opacity-40"
        >
          繼續
          <ArrowRight className="size-4" aria-hidden />
        </button>
      </Wrapper>
    </div>
  );
}
