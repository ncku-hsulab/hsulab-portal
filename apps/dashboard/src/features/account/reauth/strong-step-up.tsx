import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { Button } from "@ncku-hsulab/ui/button";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { ShieldCheck } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import { ApiError, getReauthStatus, startOAuth, verifyReauthMfa } from "@/api/client";
import type { ReauthStatus } from "@/api/contract";
import { ProviderIcon, providerLabel } from "@/components/provider-icons";
import { OtpInput } from "@/features/auth/components/otp-input";
import { useChallengeCache } from "@/features/auth/lib/passkey-challenge";
import {
  getBoundReauthOptions,
  passkeyError,
  PRESS_AGAIN,
  refusedWithoutSheet,
  registerPasskey,
  reverifyWithPasskey,
} from "@/features/auth/lib/passkeys";
import {
  Ceremony,
  CeremonyRoute,
  passkeyWaiting,
  primaryClass,
  type QuietAction,
  type StageAction,
} from "@/features/connect/lib/ceremony-stage";
import { errorMessage, UserFacingError } from "@/lib/errors";
import { useReauth } from "./reauth-context";

/**
 * The strong-session step-up (2026-12-09): the admin console and lab infrastructure (PVE, PBS,
 * Grafana) need a session verified by a Passkey, an authenticator app or a GitHub/Discord account
 * with two-factor on. This ceremony verifies with the strongest one the account has, or sets up a
 * Passkey right here when it has none, so the person is never sent somewhere else first.
 */
export type StepUpFor = "admin" | "infra";

type Method = "passkey" | "totp" | "github" | "discord";
type Step =
  | { name: "loading" }
  | { name: "unavailable"; message: string }
  | { name: "ready"; status: ReauthStatus; method: Method | "setup" }
  | { name: "waiting"; status: ReauthStatus; method: Method | "setup" };

const copy: Record<StepUpFor, { eyebrow: string; lead: string; setup: string }> = {
  admin: {
    eyebrow: "管理主控台",
    lead: "管理主控台需要更安全的驗證。",
    setup: "進入管理主控台需要 Passkey。",
  },
  infra: {
    eyebrow: "實驗室基礎設施",
    lead: "這個服務需要更安全的驗證。",
    setup: "使用這個服務需要 Passkey。",
  },
};

/** The account's strong methods, strongest first; none means a Passkey is set up first. */
export function strongMethods(status: Pick<ReauthStatus, "passkey" | "mfa" | "oauth">): Method[] {
  return [
    ...(status.passkey ? (["passkey"] as const) : []),
    ...(status.mfa ? (["totp"] as const) : []),
    ...status.oauth,
  ];
}

const methodLabel = (method: Method | "setup") =>
  method === "passkey"
    ? "用 Passkey 驗證"
    : method === "totp"
      ? "用驗證器驗證"
      : method === "setup"
        ? "設定 Passkey"
        : `用 ${providerLabel[method]} 驗證`;

/** As a page of its own: the step-up fills the window (a ceremony, no shell navigation). */
export function StrongStepUpRoute(props: Parameters<typeof StrongStepUp>[0]) {
  return (
    <CeremonyRoute>
      <StrongStepUp {...props} />
    </CeremonyRoute>
  );
}

export function StrongStepUp({
  purpose,
  returnPath,
  onVerified,
  onCancel,
}: {
  purpose: StepUpFor;
  /** The dashboard path a GitHub/Discord round trip comes back to. */
  returnPath: string;
  onVerified: () => void;
  onCancel: () => void;
}) {
  const [step, setStep] = useState<Step>({ name: "loading" });
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const guard = useReauth();

  useEffect(() => {
    const controller = new AbortController();
    setStep({ name: "loading" });
    getReauthStatus(controller.signal)
      .then((status) => {
        if (controller.signal.aborted) return;
        if (status.strong) return onVerified();
        setStep({ name: "ready", status, method: strongMethods(status)[0] ?? "setup" });
      })
      .catch((failure: unknown) => {
        if (controller.signal.aborted) return;
        setStep({
          name: "unavailable",
          message: errorMessage(failure, "暫時無法開始驗證，請稍後再試。"),
        });
      });
    return () => controller.abort();
    // onVerified is a fresh closure each render; the status is read once per attempt.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt]);

  // Ready before the click, so get() runs inside it (WebKit needs the user activation).
  const ready = step.name === "ready" || step.name === "waiting" ? step : null;
  const passkeyChallenge = useChallengeCache(
    getBoundReauthOptions,
    ready !== null && ready.status.passkey,
  );

  async function run(task: () => Promise<void>, fallback: string) {
    if (!ready || step.name === "waiting") return;
    setProblem(null);
    setStep({ ...ready, name: "waiting" });
    try {
      await task();
    } catch (failure) {
      const known =
        failure instanceof ApiError && failure.code === "invalid_mfa_code"
          ? "代碼不正確，請確認後再試一次。"
          : failure instanceof ApiError && failure.code === "too_many_attempts"
            ? "錯誤次數過多，請稍後再試，或改用其他方式。"
            : null;
      setProblem(
        known ??
          (ready.method === "passkey" || ready.method === "setup"
            ? passkeyError(failure)
            : errorMessage(failure, fallback)),
      );
      setStep({ ...ready, name: "ready" });
    }
  }

  function verifyPasskey() {
    void run(async () => {
      const startedAt = performance.now();
      try {
        // No await before this call: it must start within the click.
        await reverifyWithPasskey(passkeyChallenge.take());
        onVerified();
      } catch (failure) {
        if (refusedWithoutSheet(failure, performance.now() - startedAt))
          throw new UserFacingError(PRESS_AGAIN);
        throw failure;
      } finally {
        void passkeyChallenge.prime();
      }
    }, "");
  }

  function setUpPasskey() {
    void run(async () => {
      // A sign-in past the recent window confirms by email first (the account has nothing stronger).
      await guard(() => registerPasskey());
      // Then verify with it: the new Passkey is what makes this session strong.
      const status = await getReauthStatus();
      setStep({ name: "ready", status, method: "passkey" });
    }, "");
  }

  function verifyCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) return;
    void run(async () => {
      await verifyReauthMfa({ totpCode: code });
      onVerified();
    }, "暫時無法驗證，請稍後再試。");
  }

  function viaProvider(provider: "github" | "discord") {
    void run(async () => {
      window.location.assign(await startOAuth(provider, "reauth", returnPath));
      // The page leaves for the provider; stay waiting until it does.
      await new Promise(() => undefined);
    }, "暫時無法連到登入服務，請稍後再試。");
  }

  const { eyebrow, lead, setup } = copy[purpose];
  const cancel: QuietAction = { label: "取消", onClick: onCancel };

  if (step.name === "loading" || step.name === "unavailable")
    return (
      <Ceremony
        phase="idle"
        eyebrow={eyebrow}
        hero={<Hero />}
        title={
          step.name === "unavailable" ? (
            "暫時無法驗證"
          ) : (
            <PendingIndicator pending label="正在確認登入狀態" />
          )
        }
        lead={step.name === "unavailable" ? step.message : undefined}
        action={
          step.name === "unavailable"
            ? { label: "再試一次", onClick: () => setAttempt((value) => value + 1) }
            : undefined
        }
        quiet={[cancel]}
        exit={onCancel}
      />
    );

  const methods = strongMethods(step.status);
  const method = step.method;
  const others: QuietAction[] = methods
    .filter((item) => item !== method)
    .map((item) => ({
      label:
        item === "totp"
          ? "改用驗證器"
          : item === "passkey"
            ? "改用 Passkey"
            : `改用 ${providerLabel[item]}`,
      onClick: () => {
        setProblem(null);
        setCode("");
        setStep({ name: "ready", status: step.status, method: item });
      },
    }));
  const icon =
    method === "passkey" || method === "setup" ? (
      <PasskeyIcon />
    ) : method === "totp" ? undefined : (
      <ProviderIcon provider={method} />
    );
  const action: StageAction | undefined =
    method === "totp"
      ? undefined
      : {
          label: methodLabel(method),
          icon,
          onClick:
            method === "passkey"
              ? verifyPasskey
              : method === "setup"
                ? setUpPasskey
                : () => viaProvider(method),
        };

  return (
    <Ceremony
      phase={step.name === "waiting" && method !== "totp" ? "waiting" : "idle"}
      stepKey={method}
      eyebrow={eyebrow}
      hero={<Hero />}
      title={method === "setup" ? "先設定 Passkey" : "確認是你本人"}
      lead={method === "setup" ? setup : lead}
      problem={problem ?? undefined}
      action={action}
      actionNode={
        method === "totp" ? (
          <form onSubmit={verifyCode} className="flex w-full flex-col items-center gap-4">
            <OtpInput
              id="step-up-totp"
              value={code}
              onChange={setCode}
              length={6}
              label="驗證器的 6 位數代碼"
              disabled={step.name === "waiting"}
              invalid={Boolean(problem)}
              focusOnMount
            />
            <Button
              type="submit"
              disabled={!/^\d{6}$/.test(code) || step.name === "waiting"}
              className={primaryClass}
            >
              {step.name === "waiting" ? "驗證中…" : "驗證"}
            </Button>
          </form>
        ) : undefined
      }
      quiet={[...others, cancel]}
      exit={onCancel}
      waiting={
        method === "github" || method === "discord"
          ? { title: `正在前往 ${providerLabel[method]}`, hint: "完成後會回到這裡", icon }
          : passkeyWaiting(false)
      }
    />
  );
}

function Hero() {
  return (
    <span className="mx-auto grid size-20 place-items-center rounded-full bg-accent text-accent-foreground">
      <ShieldCheck className="size-9" aria-hidden strokeWidth={1.6} />
    </span>
  );
}
