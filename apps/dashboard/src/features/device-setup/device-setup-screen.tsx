import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type ReactNode } from "react";
import { CeremonyOverlay } from "@/features/connect/lib/ceremony";
import {
  Ceremony,
  type QuietAction,
  type StageAction,
} from "@/features/connect/lib/ceremony-stage";
import { notificationSettingsKey, testDevice } from "@/features/notifications/client";
import { enablePushHere, PushPermissionError } from "@/features/notifications/push";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { HowTo, installSteps, SetupHero } from "./how-to";
import { browserToOpen, deniedHelp, pushReachable, type SetupStepId } from "./model";
import { closeDeviceSetup, promptInstall } from "./store";
import type { useDeviceSetup } from "./use-device-setup";

type SetupState = ReturnType<typeof useDeviceSetup>;

/**
 * 設定這台裝置: a full-screen ceremony (no shell navigation) over the page. 稍後 and Esc close
 * it; the home card opens it again until the device is set up.
 */
export function DeviceSetupScreen({ setup }: { setup: SetupState }) {
  const [busy, setBusy] = useState(false);
  return (
    <CeremonyOverlay open={setup.open} busy={busy} onCancel={closeDeviceSetup}>
      {/* Each opening starts from the steps left at that moment. */}
      {setup.open && <SetupFlow setup={setup} busy={busy} setBusy={setBusy} />}
    </CeremonyOverlay>
  );
}

type Finished = { title: string; line?: string };

function SetupFlow({
  setup,
  busy,
  setBusy,
}: {
  setup: SetupState;
  busy: boolean;
  setBusy: (busy: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [steps] = useState<SetupStepId[]>(() => setup.plan.steps);
  const [index, setIndex] = useState(0);
  // Opened with nothing left (finished elsewhere a moment ago): straight to the ending.
  const [finished, setFinished] = useState<Finished | null>(() =>
    steps.length ? null : { title: "這台裝置設定好了" },
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null);
  const step = steps[index];
  const { install, push, device } = setup;
  const inApp = install === "open-in-browser";

  function next(done: Finished) {
    setNotice(null);
    if (index + 1 < steps.length) setIndex(index + 1);
    else setFinished(done);
  }

  // A step done outside this screen (installed from the browser menu, push allowed in another
  // tab) moves on by itself.
  const stepDone =
    (step === "install" && install === "installed") || (step === "push" && push === "done");
  useEffect(() => {
    if (!stepDone || finished) return;
    // oxlint-disable-next-line react/set-state-in-effect -- the device changed outside React
    next(step === "push" ? { title: "這台裝置設定好了" } : { title: "已加入主畫面" });
    // `next` only reads the current step.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [stepDone]);

  async function install_() {
    setBusy(true);
    try {
      await promptInstall();
    } finally {
      setBusy(false);
    }
  }

  async function enablePush() {
    if (!setup.publicKey) return;
    setBusy(true);
    setNotice(null);
    try {
      const id = await enablePushHere(setup.publicKey);
      const tested = await testDevice(id).then(
        () => true,
        () => false,
      );
      await queryClient.invalidateQueries({ queryKey: notificationSettingsKey });
      setFinished({
        title: "這台裝置設定好了",
        line: tested ? "已送出一則測試通知。" : "測試通知沒有送出，可在通知設定再試一次。",
      });
    } catch (failure) {
      // Blocked or dismissed: the step shows where to allow it instead of asking again.
      if (failure instanceof PushPermissionError) setup.recheckSupport();
      else setNotice(errorMessage(failure, "暫時無法開啟通知，請稍後再試。"));
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    const href = window.location.href;
    try {
      await navigator.clipboard.writeText(href);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  }

  const later: QuietAction = { label: "稍後", onClick: closeDeviceSetup, disabled: busy };
  const skip: QuietAction | null =
    step === "install" && !inApp && steps[index + 1] === "push" && pushReachable(push)
      ? { label: "略過", onClick: () => next({ title: "" }), disabled: busy }
      : null;

  let title: string;
  let lead: string | undefined;
  let hero: "install" | "push" | "browser";
  let how: ReactNode[] = [];
  let action: StageAction | undefined;
  if (step === "install") {
    title = inApp ? `用 ${browserToOpen(device)} 開啟` : "加入主畫面";
    hero = inApp ? "browser" : "install";
    how = installSteps(install, device);
    if (inApp) {
      lead = `${device.inApp} 內建的瀏覽器無法安裝或收通知。`;
      action = {
        label: copied === "yes" ? "已複製連結" : "複製連結",
        onClick: () => void copyLink(),
      };
    } else if (device.platform === "ios") lead = "通知只能從主畫面的 App 收到。";
    else
      lead = device.platform === "android" ? "之後從主畫面開啟。" : "之後可從 Dock 或工作列開啟。";
    if (install === "prompt")
      action = { label: "安裝", onClick: () => void install_(), disabled: busy };
  } else {
    title = "開啟通知";
    hero = "push";
    if (push === "denied") {
      lead = "通知已被封鎖，改為允許後回到這裡。";
      how = deniedHelp(device, setup.standalone);
    } else {
      lead = "開啟後會送一則測試通知。";
      action = {
        label: busy ? "正在開啟…" : "開啟通知",
        onClick: () => void enablePush(),
        disabled: busy || push !== "ask",
      };
    }
  }

  return (
    <Ceremony
      phase={finished ? "done" : "idle"}
      stepKey={step ?? "none"}
      enterFrom={index > 0 ? "right" : undefined}
      eyebrow={<Progress total={steps.length} current={index} />}
      hero={<SetupHero badge={hero} />}
      title={title}
      lead={lead}
      action={action}
      quiet={skip ? [later, skip] : [later]}
      notice={
        notice ? (
          <p role="alert" className="text-center text-[14px] text-destructive">
            {notice}
          </p>
        ) : copied === "failed" ? (
          <p className="text-center text-[14px] break-all text-muted-foreground select-all">
            {window.location.href}
          </p>
        ) : undefined
      }
      done={
        finished
          ? { title: finished.title, line: finished.line, label: "完成", onDone: closeDeviceSetup }
          : undefined
      }
    >
      {how.length > 0 ? <HowTo steps={how} label={`${title}的步驟`} /> : undefined}
    </Ceremony>
  );
}

/** 設定這台裝置, with where this step sits when there is more than one. */
function Progress({ total, current }: { total: number; current: number }) {
  return (
    <span className="inline-flex items-center gap-3">
      設定這台裝置
      {total > 1 && (
        <span className="inline-flex items-center gap-1.5" aria-hidden>
          {Array.from({ length: total }, (_, index) => (
            <span
              key={index}
              className={cn(
                "h-1.5 rounded-full transition-all duration-300 motion-reduce:transition-none",
                index === current ? "w-5 bg-primary" : "w-1.5 bg-foreground/20",
              )}
            />
          ))}
        </span>
      )}
      {total > 1 && (
        <span className="sr-only">
          第 {current + 1} 步，共 {total} 步
        </span>
      )}
    </span>
  );
}
