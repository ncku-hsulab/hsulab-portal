import { ArrowRight } from "lucide-react";
import { displayCode } from "@/features/auth/components/otp-code";
import { useEffect, useState, type FormEvent } from "react";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Section } from "@ncku-hsulab/ui/list";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { OtpInput } from "@/features/auth/components/otp-input";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { ConnectNav, Viewer } from "../connect-page";
import { install, useThisPlatform, type Platform } from "@/features/cli/session";
import { cliCommands, copyable } from "../lib/cli-commands";
import { Terminal } from "../lib/ui";
import { DocLink } from "@/features/docs/doc-link";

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

const platforms = (["unix", "windows"] as const).map((value) => ({
  value,
  label: install[value].label,
}));
/** Windows cannot ask for the rights by itself. */
const elevated = "用系統管理員身分開啟 PowerShell 執行";

/** Every way needs it first: the command that installs hsulab, for the system chosen. */
function InstallSection({
  step,
  where = "",
  platform,
  onPlatform,
}: {
  step: number;
  /** Which computer it is for, when the way's name does not say so. */
  where?: string;
  platform: Platform;
  onPlatform: (platform: Platform) => void;
}) {
  return (
    <Section
      caption={`${step} · 安裝 hsulab`}
      action={
        <Segmented
          size="sm"
          label="系統"
          value={platform}
          options={platforms}
          onChange={onPlatform}
        />
      }
      info={
        <>
          hsulab 是指令工具，之後的指令會用它在機器上裝好 Connect。找不到 hsulab
          指令時，照安裝程式的提示設定 PATH，或重新開啟終端機。{" "}
          <DocLink topic="cli" variant="info" />
        </>
      }
      footer={`${where}已經安裝就跳過。`}
    >
      <Terminal lines={[install[platform].command]} copy={install[platform].command} />
    </Section>
  );
}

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
  const [error, setError] = useState("");
  function go() {
    if (code.length !== CODE_LENGTH) return setError("代碼是 10 個英數字，例如 ABCDE-FGHJK。");
    onCode(displayCode(code));
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    go();
  }
  // The machine is usually another device than this one, so its system is asked, not detected.
  const [machinePlatform, setMachinePlatform] = useState<Platform>("unix");
  const here = useThisPlatform();
  const [chosenHere, setChosenHere] = useState<Platform | null>(null);
  const Wrapper = form ? "form" : "div";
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
                  經 SSH 在伺服器上安裝 hsulabd，由你電腦上的 hsulab
                  直接簽署加入，不經過入口，也不必比對代碼。第一次會先請你登入，並授權這台電腦。{" "}
                  <DocLink topic="connect-machines" section="methods" variant="info" />
                </>
              }
              footer="在你的電腦上執行；機器不必先裝 hsulab。"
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
              info="權杖由你的電腦簽署，入口無法偽造。用 --count 與 --expires 調整台數與期限（最長 168h）。"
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
            <InstallSection step={1} platform={machinePlatform} onPlatform={setMachinePlatform} />
            <Section
              caption="2 · 加入這台機器"
              info="終端機會顯示 QR code 與代碼，用手機掃描或在下面輸入。"
              footer={machinePlatform === "windows" ? `${elevated}。` : undefined}
            >
              <Terminal
                lines={[cliCommands.addHere, "→ 裝置代碼: ABCDE-FGHJK"]}
                copy={cliCommands.addHere}
              />
            </Section>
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
                  3 · 輸入代碼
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
                  {error || "下一步會顯示要求加入的機器。"}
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
          </>
        )}
      </div>
    </>
  );
}
