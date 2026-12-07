import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { PendingIndicator, useDelayedPending } from "@ncku-hsulab/ui/loading";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "@/api/client";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { CeremonyOverlay } from "@/features/connect/lib/ceremony";
import { Ceremony } from "@/features/connect/lib/ceremony-stage";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import { approvalOptions, approvalRequest, approve, deny, type ApprovalRequest } from "./api";
import { subscribe } from "./live";
import { DocLink } from "@/features/docs/doc-link";
import { closeShownNotifications } from "@/features/notifications/push";

/** The query a sign-in request's push opens: `/apps?sign-in-request=<id>`. */
export const REQUEST_PARAM = "sign-in-request";

type Result = "approved" | "denied" | "closed" | "mismatch" | "expired";

const results: Record<Result, { title: string; line: string; tone: "good" | "quiet" | "stop" }> = {
  approved: { title: "已核准", line: "新裝置已登入。", tone: "good" },
  denied: { title: "已拒絕", line: "沒有任何裝置登入。", tone: "quiet" },
  closed: { title: "已在其他裝置處理", line: "這次登入不需要再核准。", tone: "quiet" },
  mismatch: { title: "數字不符，已取消", line: "新裝置沒有登入。", tone: "stop" },
  expired: { title: "請求已逾時", line: "新裝置沒有登入。", tone: "quiet" },
};

const relative = (iso: string) => {
  const seconds = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  return seconds < 60 ? "剛剛" : `${Math.round(seconds / 60)} 分鐘前`;
};

/**
 * 用其他裝置核准登入, on a device that is signed in: listens for requests (the live channel, or
 * the push this device was sent) and opens the focus-screen ceremony: which device, then the
 * three numbers, then a Passkey. Another device handling it closes this one.
 */
export function SignInApprovalHost() {
  const [id, setId] = useState<string | null>(null);
  const [closedElsewhere, setClosedElsewhere] = useState<string | null>(null);
  const current = useRef<string | null>(null);
  useEffect(() => {
    current.current = id;
  }, [id]);

  useEffect(() => {
    // Opened from the push: the request rides in the address, which is then tidied up.
    const fromAddress = () => {
      const url = new URL(window.location.href);
      const requested = url.searchParams.get(REQUEST_PARAM);
      if (!requested) return;
      url.searchParams.delete(REQUEST_PARAM);
      window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
      setClosedElsewhere(null);
      setId(requested);
    };
    fromAddress();
    window.addEventListener("hsulab:location", fromAddress);
    window.addEventListener("popstate", fromAddress);
    const stop = subscribe("signin-approval", (event) => {
      if (event.type === "request" && current.current === null) {
        setClosedElsewhere(null);
        setId(event.id);
      }
      if (event.type === "closed") setClosedElsewhere(event.id);
    });
    return () => {
      stop();
      window.removeEventListener("hsulab:location", fromAddress);
      window.removeEventListener("popstate", fromAddress);
    };
  }, []);

  if (!id) return null;
  return (
    <ApprovalCeremony
      key={id}
      id={id}
      closedElsewhere={closedElsewhere === id}
      onClose={() => setId(null)}
    />
  );
}

function ApprovalCeremony({
  id,
  closedElsewhere,
  onClose,
}: {
  id: string;
  closedElsewhere: boolean;
  onClose: () => void;
}) {
  const reauth = useReauth();
  const reduced = Boolean(useReducedMotion());
  const [request, setRequest] = useState<ApprovalRequest | null>(null);
  const [step, setStep] = useState<"pick" | "confirm">("pick");
  const [picked, setPicked] = useState<number | null>(null);
  const [ready, setReady] = useState<{ challengeId: string; options: unknown } | null>(null);
  const [busy, setBusy] = useState(false);
  // pick() refuses a second number at once; the numbers grey out only past 300 ms.
  const slow = useDelayedPending(busy);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [hasPasskey, setHasPasskey] = useState(true);

  // The ceremony is on screen: this device's push for the request is not needed any more.
  useEffect(() => {
    void closeShownNotifications(`sign-in:${id}`).catch(() => undefined);
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    approvalRequest(id, controller.signal)
      .then((loaded) => {
        setRequest(loaded);
        setHasPasskey(loaded.hasPasskey);
        if (loaded.state !== "pending")
          setResult(
            loaded.state === "approved" || loaded.state === "cancelled"
              ? "closed"
              : (loaded.state as Result),
          );
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult("expired");
      });
    return () => controller.abort();
  }, [id]);

  // Another device approved or denied first: this one says so instead of asking.
  useEffect(() => {
    if (closedElsewhere && !result && !busy) setResult("closed");
  }, [closedElsewhere, result, busy]);

  function ended(error: unknown): boolean {
    if (!(error instanceof ApiError) || error.status !== 409) return false;
    setResult(
      error.code === "mismatch" ? "mismatch" : error.code === "expired" ? "expired" : "closed",
    );
    return true;
  }

  async function pick(number: number) {
    if (busy) return;
    setPicked(number);
    setProblem(null);
    setBusy(true);
    try {
      // Fetched now, so the Passkey sheet opens inside the next tap (WebKit needs that).
      setReady(await approvalOptions(id, number));
      setStep("confirm");
    } catch (error) {
      if (ended(error)) return;
      if (error instanceof ApiError && error.code === "no_passkey") setHasPasskey(false);
      else setProblem("暫時無法繼續，請再試一次。");
    } finally {
      setBusy(false);
    }
  }

  async function confirm() {
    if (!ready || picked === null) return;
    setProblem(null);
    setBusy(true);
    try {
      const publicKey = PublicKeyCredential.parseRequestOptionsFromJSON(
        ready.options as PublicKeyCredentialRequestOptionsJSON,
      );
      const credential = await navigator.credentials.get({ publicKey });
      if (!(credential instanceof PublicKeyCredential)) throw new Error("no credential");
      await approve(id, {
        number: picked,
        challengeId: ready.challengeId,
        credential: credential.toJSON(),
      });
      setResult("approved");
    } catch (error) {
      if (ended(error)) return;
      setProblem(passkeyError(error));
      // A used or abandoned challenge cannot be tried again: fetch a fresh one.
      void approvalOptions(id, picked).then(setReady, (failure: unknown) => void ended(failure));
    } finally {
      setBusy(false);
    }
  }

  async function createPasskey() {
    setProblem(null);
    setBusy(true);
    try {
      await reauth(registerPasskey);
      setHasPasskey(true);
      if (picked !== null) await pick(picked);
    } catch (error) {
      if (!(error instanceof ReauthCancelled)) setProblem(passkeyError(error));
    } finally {
      setBusy(false);
    }
  }

  async function refuse() {
    setBusy(true);
    try {
      await deny(id);
      setResult("denied");
    } catch (error) {
      if (!ended(error)) setProblem("暫時無法拒絕，請再試一次。");
    } finally {
      setBusy(false);
    }
  }

  const ending = result ? results[result] : null;
  const details = request && (
    <dl className="mx-auto mt-2 grid w-fit max-w-full grid-cols-[auto_1fr] gap-x-6 gap-y-2 text-left text-[15px]">
      <dt className="text-muted-foreground">裝置</dt>
      <dd>{request.device}</dd>
      {request.ipAddress && (
        <>
          <dt className="text-muted-foreground">IP</dt>
          <dd className="tabular-nums">{request.ipAddress}</dd>
        </>
      )}
      <dt className="text-muted-foreground">時間</dt>
      <dd>{relative(request.createdAt)}</dd>
    </dl>
  );

  const numbers = request && (
    <div
      role="group"
      aria-label="新裝置上顯示的數字"
      className="grid w-full grid-cols-3 gap-3 sm:w-80"
    >
      {request.choices.map((number, index) => (
        <m.button
          key={number}
          type="button"
          disabled={slow}
          aria-disabled={busy || undefined}
          onClick={() => void pick(number)}
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: reduced ? 0 : 0.2 + index * 0.05, duration: 0.28 }}
          whileTap={reduced ? undefined : { scale: 0.96 }}
          className={cn(
            "h-20 rounded-3xl bg-card text-[34px] font-semibold tabular-nums shadow-soft",
            "focus-inset disabled:opacity-60",
            picked === number && busy && "ring-2 ring-primary",
          )}
        >
          {number}
        </m.button>
      ))}
    </div>
  );

  const hero = (
    <span className="mx-auto grid size-16 place-items-center rounded-[22px] bg-primary/10 text-primary">
      <PasskeyIcon className="size-8" />
    </span>
  );
  return (
    <CeremonyOverlay open busy={busy} onCancel={onClose}>
      {!request && !ending ? (
        // The real frame at once; a small spinner in the title's place only past 300 ms.
        <Ceremony
          phase="idle"
          stepKey="pick"
          eyebrow="登入請求"
          hero={hero}
          title={<PendingIndicator pending label="正在讀取登入請求" />}
        />
      ) : (
        <Ceremony
          phase={ending ? "done" : busy && step === "confirm" ? "waiting" : "idle"}
          stepKey={hasPasskey ? step : "create"}
          enterFrom={step === "confirm" ? "right" : undefined}
          eyebrow="登入請求"
          hero={hero}
          title={
            !hasPasskey
              ? "先在這台裝置建立 Passkey"
              : step === "pick"
                ? "要讓新裝置登入嗎？"
                : `用 Passkey 核准 ${picked}`
          }
          lead={
            !hasPasskey
              ? "核准登入需要 Passkey。建立後就能繼續。"
              : step === "pick"
                ? "點選新裝置上顯示的數字"
                : "確認後，新裝置會直接登入。"
          }
          problem={problem}
          technical={
            <p>
              新裝置只有在你點對數字並通過 Passkey 後才會登入；請求 2 分鐘後失效，只能使用一次。{" "}
              <DocLink topic="account-signin" section="device-approval" newTab />
            </p>
          }
          {...(hasPasskey && step === "pick"
            ? { actionNode: numbers }
            : {
                action: {
                  label: hasPasskey ? "用 Passkey 核准" : "建立 Passkey",
                  icon: <PasskeyIcon className="size-5" />,
                  disabled: busy,
                  onClick: () => void (hasPasskey ? confirm() : createPasskey()),
                },
              })}
          quiet={[
            {
              label: "不是我，拒絕",
              onClick: () => void refuse(),
              disabled: busy,
              tone: "destructive",
            },
          ]}
          exit={onClose}
          waiting={{ title: "請用 Passkey 確認", hint: "依裝置的提示操作" }}
          done={
            ending
              ? { title: ending.title, line: ending.line, tone: ending.tone, onDone: onClose }
              : undefined
          }
        >
          {details}
        </Ceremony>
      )}
    </CeremonyOverlay>
  );
}
