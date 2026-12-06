import { ArrowRight } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Section } from "@ncku-hsulab/ui/list";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { OtpInput } from "@/features/auth/components/otp-input";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import type { ConnectNav, Viewer } from "../connect-page";
import { cliCommands, copyable } from "../lib/cli-commands";
import { Terminal } from "../lib/ui";
import { DocLink } from "@/features/docs/doc-link";

export const CODE_LENGTH = 8;

/** 加入機器 (proposal §2.10): every enrollment method, one at a time, so nobody has to remember CLI flags. */
export function AddMachinePage({ viewer, nav }: { viewer: Viewer; nav: ConnectNav }) {
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={nav.crumbs([{ label: "加入機器", href: "" }])}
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

/**
 * The two ways to add a machine and the code field, without a page around it: the Connect page
 * and the 自架服務 create flow (which adds a machine without leaving the flow) both use it.
 */
export function AddMachineBody({
  isAdmin,
  onCode,
  form = true,
}: {
  isAdmin: boolean;
  /** The code typed, as `ABCD-EFGH`. */
  onCode: (code: string) => void;
  /** Inside another form (a create flow): the code field submits with its own button only. */
  form?: boolean;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  function go() {
    if (code.length !== CODE_LENGTH) return setError("代碼是 8 個英數字，例如 WDJB-MJHT。");
    onCode(`${code.slice(0, 4)}-${code.slice(4)}`);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    go();
  }
  const Wrapper = form ? "form" : "div";
  // One way at a time (2026-12-04): the switch says which, the details are behind ⓘ.
  const [how, setHow] = useState<"ssh" | "code" | "batch">("ssh");
  const ways = [
    { value: "ssh", label: "從電腦" },
    { value: "code", label: "在機器上" },
    ...(isAdmin ? [{ value: "batch", label: "批次" }] : []),
  ] as { value: "ssh" | "code" | "batch"; label: string }[];
  return (
    <>
      <div className="mb-4 sm:px-4" data-tour="enroll-ways">
        <Segmented label="加入方式" value={how} options={ways} onChange={setHow} />
      </div>
      <div data-tour="enroll-panel">
        {how === "ssh" && (
          <Section
            caption="從電腦加入（建議）"
            info={
              <>
                經 SSH 在伺服器上安裝 hsulabd，由你電腦上的 hsulab
                直接簽署加入，不經過入口，也不必比對代碼。{" "}
                <DocLink topic="connect-machines" section="methods" variant="info" />
              </>
            }
            footer="在你的電腦上執行。"
          >
            <Terminal lines={[cliCommands.addOverSsh]} copy={cliCommands.addOverSsh} />
          </Section>
        )}
        {how === "batch" && (
          <>
            <Section
              caption="1 · 在你的電腦簽署權杖"
              info="權杖由你的電腦簽署，入口無法偽造。用 --count 與 --expires 調整台數與期限（最長 168h）。"
              footer="權杖只顯示一次。"
            >
              <Terminal lines={[cliCommands.joinToken]} copy={cliCommands.joinToken} />
            </Section>
            <Section
              caption="2 · 在每台機器上加入"
              footer="把 <token> 換成權杖，機器會以實驗室機器加入。"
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
              caption="在機器上執行"
              info="終端機會顯示 QR code 與代碼，用手機掃描或在下面輸入。"
            >
              <Terminal
                lines={[cliCommands.addHere, "→ 代碼 WDJB-MJHT"]}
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
                  className="mb-2 block text-[13px] text-muted-foreground"
                >
                  輸入代碼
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
                  label="8 個英數字的加入代碼"
                />
                <p
                  className={cn(
                    "mt-2 min-h-5 text-[13px]",
                    error ? "text-destructive" : "text-muted-foreground",
                  )}
                >
                  {error || "下一步會顯示要求加入的機器。"}
                </p>
                <button
                  type={form ? "submit" : "button"}
                  onClick={form ? undefined : go}
                  disabled={code.length !== CODE_LENGTH}
                  className="mt-3 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full bg-primary text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring focus-visible:outline-primary-foreground focus-visible:-outline-offset-4 disabled:opacity-40"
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
