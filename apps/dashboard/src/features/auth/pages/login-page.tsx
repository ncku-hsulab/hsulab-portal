import { ArrowLeft, Fingerprint, Loader2 } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion, type Transition } from "motion/react";
import { useState, type FormEvent, type PointerEvent } from "react";
import { ApiError, startEmailLogin, verifyEmailLogin } from "@/api/client";
import type { Me } from "@/api/contract";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import { OtpInput } from "../components/otp-input";
import { loginWithPasskey, passkeyError } from "../lib/passkeys";

const ease = [0.22, 1, 0.36, 1] as const;
const wordmark = ["H", "S", "U", "L", "A", "B", "."];

/** Identity and code steps slide past each other in the direction of travel (±1). */
const slide = {
  enter: (direction: number) => ({ opacity: 0, x: 24 * direction }),
  center: { opacity: 1, x: 0 },
  exit: (direction: number) => ({ opacity: 0, x: -24 * direction }),
};

/** Entrance for the form column: each block rises in turn. */
const rise = (index: number) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: { duration: 0.7, delay: 0.3 + index * 0.08, ease } satisfies Transition,
});

/** The lab's identity only: mark, wordmark and affiliation; no slogans. */
function BrandPanel({ reduced }: { reduced: boolean }) {
  const [pointer, setPointer] = useState({ x: 0, y: 0 });
  const draw = (delay: number, duration = 0.9): Transition => ({
    pathLength: { delay, duration, ease: [0.65, 0, 0.35, 1] },
  });
  function track(event: PointerEvent<HTMLElement>) {
    if (reduced || event.pointerType !== "mouse") return;
    const box = event.currentTarget.getBoundingClientRect();
    setPointer({
      x: ((event.clientX - box.left) / box.width) * 2 - 1,
      y: ((event.clientY - box.top) / box.height) * 2 - 1,
    });
  }
  const drift = (amount: number) => ({ x: pointer.x * amount, y: pointer.y * amount });
  const follow: Transition = { type: "spring", stiffness: 60, damping: 20 };
  return (
    <aside
      aria-hidden
      onPointerMove={track}
      className="relative isolate flex min-h-52 flex-col justify-between gap-8 overflow-hidden bg-primary p-6 text-primary-foreground sm:p-10 lg:min-h-0 xl:p-14"
    >
      {/* Graph-paper dots and the logo's ring enlarged, both drifting slightly with the pointer. */}
      <motion.span
        initial={reduced ? false : { opacity: 0 }}
        animate={{ opacity: 1, ...drift(8) }}
        transition={{ opacity: { duration: 1.4, delay: 0.2 }, default: follow }}
        className="absolute -inset-6 -z-10 bg-[radial-gradient(circle,rgb(255_255_255/0.14)_1px,transparent_1.4px)] bg-size-[24px_24px] mask-[radial-gradient(120%_90%_at_85%_10%,#000_20%,transparent_75%)]"
      />
      <motion.span
        animate={drift(14)}
        transition={follow}
        className="absolute -top-[18%] -right-[22%] -z-10 hidden aspect-square w-[min(78%,620px)] text-primary-foreground/20 lg:block"
      >
        <svg viewBox="0 0 200 200" fill="none" className="size-full rotate-120">
          <motion.circle
            cx="100"
            cy="100"
            r="99"
            stroke="currentColor"
            strokeWidth="0.5"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={draw(0.3, 2.2)}
          />
          <motion.circle
            cx="100"
            cy="100"
            r="72"
            stroke="currentColor"
            strokeWidth="0.35"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={draw(0.55, 2.2)}
          />
        </svg>
        <motion.span
          className="absolute inset-0"
          initial={reduced ? false : { opacity: 0, rotate: 0 }}
          animate={reduced ? { opacity: 1 } : { opacity: 1, rotate: 360 }}
          transition={{
            opacity: { delay: 2.2, duration: 0.6 },
            rotate: { delay: 2.2, duration: 90, ease: "linear", repeat: Infinity },
          }}
        >
          <span className="absolute top-1/2 -left-[5px] -mt-[5px] size-2.5 rounded-full bg-marker shadow-[0_0_0_6px_rgb(205_240_79/0.14)]" />
        </motion.span>
      </motion.span>

      <span className="relative grid size-11 place-items-center">
        <svg viewBox="0 0 88 88" fill="none" className="absolute inset-0 size-full -rotate-90">
          <motion.circle
            cx="44"
            cy="44"
            r="42"
            stroke="currentColor"
            strokeWidth="4.4"
            initial={reduced ? false : { pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={draw(0.1)}
          />
        </svg>
        <motion.span
          initial={reduced ? false : { opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4, duration: 0.5, ease }}
          className="text-[22px] leading-none font-extrabold"
        >
          H
        </motion.span>
        <motion.span
          initial={reduced ? false : { scale: 0 }}
          animate={{ scale: 1 }}
          transition={{ delay: 0.75, type: "spring", stiffness: 500, damping: 14 }}
          className="absolute -right-0.5 bottom-px size-2.5 rounded-full bg-marker"
        />
      </span>

      <motion.div animate={drift(-10)} transition={follow}>
        <motion.p
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.7, duration: 0.8 }}
          className="mb-4 flex items-center gap-3 font-mono text-[11px] tracking-[0.12em] text-primary-foreground/60"
        >
          <motion.span
            initial={reduced ? false : { scaleX: 0 }}
            animate={{ scaleX: 1 }}
            transition={{ delay: 0.8, duration: 0.7, ease }}
            className="h-[1.5px] w-7 origin-left bg-marker"
          />
          國立成功大學 / 敏求智慧運算學院
        </motion.p>
        <p className="flex text-[64px] leading-[0.8] font-extrabold tracking-[-0.04em] sm:text-[88px] xl:text-[128px]">
          {wordmark.map((letter, index) => (
            // Each letter rises out of its own mask; the negative inset keeps glyph edges intact.
            <span key={index} className="block [clip-path:inset(-0.3em_-0.2em_0_-0.2em)]">
              <motion.span
                initial={reduced ? false : { y: "105%" }}
                animate={{ y: 0 }}
                whileHover={reduced ? undefined : { y: "-7%" }}
                transition={{ duration: 0.9, delay: 0.25 + index * 0.055, ease }}
                className={cn("block", index > 2 && "text-marker")}
              >
                {letter}
              </motion.span>
            </span>
          ))}
        </p>
        <motion.p
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1, duration: 0.8 }}
          className="mt-4 text-sm text-primary-foreground/70"
        >
          單一入口
        </motion.p>
      </motion.div>
    </aside>
  );
}

/** Sign in with a Passkey, or with an 8-digit code sent by email. */
export function LoginPage({
  onAuthenticated,
  continuing,
}: {
  onAuthenticated: (me: Me) => void;
  /** An app is waiting for this sign-in (a validated returnTo is present). */
  continuing: boolean;
}) {
  const [identity, setIdentity] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"identity" | "code">("identity");
  const [returned, setReturned] = useState(false);
  const [busy, setBusy] = useState<"passkey" | "submit" | "resend" | null>(null);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy("submit");
    setMessage(null);
    try {
      if (step === "identity") {
        await startEmailLogin(identity.trim());
        setStep("code");
      } else {
        onAuthenticated(await verifyEmailLogin(identity.trim(), code));
      }
    } catch (error) {
      setMessage({
        error: true,
        text:
          error instanceof ApiError && error.status === 401
            ? "驗證碼無效或已過期，請重新確認。"
            : error instanceof Error
              ? error.message
              : "登入暫時無法完成。",
      });
    } finally {
      setBusy(null);
    }
  }

  async function passkeyLogin() {
    setBusy("passkey");
    setMessage(null);
    try {
      onAuthenticated(await loginWithPasskey());
    } catch (error) {
      setMessage({ error: true, text: passkeyError(error) });
    } finally {
      setBusy(null);
    }
  }

  async function resend() {
    setBusy("resend");
    try {
      await startEmailLogin(identity.trim());
      setMessage({ error: false, text: "已重新寄送；伺服器可能有冷卻時間。" });
    } catch (error) {
      setMessage({
        error: true,
        text: error instanceof Error ? error.message : "目前無法重新寄送。",
      });
    } finally {
      setBusy(null);
    }
  }

  const reduced = useReducedMotion() ?? false;
  // The staggered entrance plays once, on arrival; coming back from the code step just slides.
  const enter = (index: number) => (reduced || returned ? {} : rise(index));
  const direction = step === "code" ? 1 : -1;

  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <BrandPanel reduced={reduced} />

      <main className="flex overflow-hidden px-5 py-10 sm:px-10">
        <div className="relative m-auto w-full max-w-[360px] max-lg:mt-0">
          <AnimatePresence mode="popLayout" initial={false} custom={direction}>
            <motion.div
              key={step}
              custom={direction}
              variants={reduced ? undefined : slide}
              initial="enter"
              animate="center"
              exit="exit"
              transition={{ duration: 0.32, ease }}
            >
              {step === "identity" ? (
                <>
                  <motion.h1 {...enter(0)} className="text-[28px] font-semibold tracking-tight">
                    登入
                  </motion.h1>
                  <motion.p {...enter(1)} className="mt-1.5 text-sm text-muted-foreground">
                    {continuing
                      ? "登入後會返回原本的應用。"
                      : "使用 Passkey 或電子郵件驗證碼登入 HsuLab 帳號。"}
                  </motion.p>
                  <motion.div {...enter(2)}>
                    <Button
                      type="button"
                      onClick={() => void passkeyLogin()}
                      disabled={busy !== null}
                      className="group mt-8 h-11 w-full rounded-full transition-transform active:scale-[0.985]"
                    >
                      {busy === "passkey" ? (
                        <Loader2 className="animate-spin" />
                      ) : (
                        <Fingerprint className="transition-transform duration-300 group-hover:scale-110 group-hover:text-marker" />
                      )}
                      使用 Passkey
                    </Button>
                  </motion.div>
                  <motion.div
                    {...enter(3)}
                    className="my-6 flex items-center gap-3 text-xs text-muted-foreground"
                  >
                    <span className="h-px flex-1 bg-border" />或
                    <span className="h-px flex-1 bg-border" />
                  </motion.div>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setStep("identity");
                      setReturned(true);
                      setCode("");
                      setMessage(null);
                    }}
                    className="group -ml-1 mb-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
                  >
                    <ArrowLeft
                      className="size-4 transition-transform group-hover:-translate-x-0.5"
                      aria-hidden
                    />
                    返回
                  </button>
                  <h1 className="text-2xl font-semibold tracking-tight">輸入驗證碼</h1>
                  <p className="mt-1.5 text-sm text-muted-foreground">
                    若 <span className="text-foreground">{identity}</span>{" "}
                    可使用電子郵件登入，驗證碼已寄出。
                  </p>
                </>
              )}

              <motion.form
                {...(step === "identity" ? enter(4) : {})}
                onSubmit={submit}
                className={cn("grid gap-4", step === "code" && "mt-7")}
              >
                {step === "identity" ? (
                  <div className="grid gap-1.5">
                    <Label htmlFor="login-identity">帳號或電子郵件</Label>
                    <Input
                      id="login-identity"
                      required
                      minLength={2}
                      maxLength={254}
                      value={identity}
                      onChange={(event) => setIdentity(event.target.value)}
                      autoComplete="username"
                      className="h-11 rounded-xl bg-card"
                    />
                  </div>
                ) : (
                  <div className="grid gap-1.5">
                    <Label htmlFor="login-code" className="sr-only">
                      8 位數驗證碼
                    </Label>
                    <OtpInput
                      id="login-code"
                      value={code}
                      onChange={setCode}
                      disabled={busy === "submit"}
                      invalid={message?.error}
                    />
                  </div>
                )}

                <AnimatePresence initial={false}>
                  {message && (
                    <motion.p
                      key={message.text}
                      role={message.error ? "alert" : "status"}
                      initial={reduced ? false : { opacity: 0, height: 0 }}
                      animate={{ opacity: 1, height: "auto" }}
                      exit={reduced ? undefined : { opacity: 0, height: 0 }}
                      transition={{ duration: 0.25, ease }}
                      className={cn(
                        "overflow-hidden text-sm",
                        message.error ? "text-destructive" : "text-muted-foreground",
                      )}
                    >
                      {message.text}
                    </motion.p>
                  )}
                </AnimatePresence>

                <Button
                  type="submit"
                  variant={step === "identity" ? "outline" : "default"}
                  disabled={busy !== null || (step === "code" && code.length < 8)}
                  className="h-11 w-full rounded-full transition-transform active:scale-[0.985]"
                >
                  {busy === "submit" && <Loader2 className="animate-spin" />}
                  {step === "identity" ? "寄送驗證碼" : "登入"}
                </Button>
              </motion.form>

              {step === "code" && (
                <button
                  type="button"
                  disabled={busy !== null}
                  onClick={() => void resend()}
                  className="mt-4 text-sm text-muted-foreground underline-offset-4 hover:text-foreground hover:underline disabled:opacity-50"
                >
                  {busy === "resend" ? "寄送中…" : "重新寄送"}
                </button>
              )}
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
    </div>
  );
}
