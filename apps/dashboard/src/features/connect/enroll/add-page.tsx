import { ArrowRight } from "lucide-react";
import { useState, type FormEvent } from "react";
import { PageHeader } from "@/components/page-layout";
import { Group } from "@/components/settings-page";
import { OtpInput } from "@/features/auth/components/otp-input";
import { cn } from "@/lib/utils";
import type { ConnectNav, Viewer } from "../connect-page";
import { Terminal } from "../lib/ui";

export const CODE_LENGTH = 8;

/** 加入機器 (proposal §2.10): both enrollment methods, so nobody has to remember CLI flags. */
export function AddMachinePage({ viewer, nav }: { viewer: Viewer; nav: ConnectNav }) {
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  function submit(event: FormEvent) {
    event.preventDefault();
    if (code.length !== CODE_LENGTH) return setError("代碼是 8 個英數字，例如 WDJB-MJHT。");
    nav.go({ name: "enroll", code: `${code.slice(0, 4)}-${code.slice(4)}` });
  }
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={nav.crumbs([{ label: "加入機器", href: "" }])}
        title="加入機器"
      />
      <Group title="從筆電加入伺服器（建議）">
        <Terminal
          lines={["hsulab machine add --ssh user@host --name gpu1"]}
          copy="hsulab machine add --ssh user@host --name gpu1"
        />
        <p className="mt-3 px-1 text-[13.5px] text-pretty text-muted-foreground">
          透過 SSH 安裝並簽署，不經過入口，也不用比對代碼。
        </p>
      </Group>
      <Group title="在機器上加入">
        <Terminal
          lines={["sudo hsulab machine add", "→ 代碼 WDJB-MJHT"]}
          copy="sudo hsulab machine add"
        />
        <p className="mt-3 px-1 text-[13.5px] text-pretty text-muted-foreground">
          終端機會顯示 QR code 與代碼，用手機掃描或在這裡輸入。
        </p>
        <form onSubmit={submit} className="mt-5 max-w-md px-1" noValidate>
          <label htmlFor="enroll-code" className="mb-2 block text-[13px] text-muted-foreground">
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
            {error || "下一步會顯示是哪台機器要求加入。"}
          </p>
          <button
            type="submit"
            disabled={code.length !== CODE_LENGTH}
            className="mt-3 inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-full bg-primary text-[14px] font-medium text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:outline-none disabled:opacity-40"
          >
            繼續
            <ArrowRight className="size-4" aria-hidden />
          </button>
        </form>
      </Group>
      {viewer.isAdmin && (
        <Group title="實驗室批次加入">
          <Terminal
            lines={["hsulab machine join-token --lab --count 10 --expires 1h"]}
            copy="hsulab machine join-token --lab --count 10 --expires 1h"
          />
          <p className="mt-3 px-1 text-[13.5px] text-pretty text-muted-foreground">
            簽署一組加入權杖，交給要加入的伺服器。
          </p>
        </Group>
      )}
    </>
  );
}
