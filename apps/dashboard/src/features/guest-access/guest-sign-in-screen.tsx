import { ArrowRight, Loader2, Mail, UserRound, UsersRound } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { PasskeyIcon } from "@/components/passkey-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useChallenge } from "@/features/auth/challenge";
import { OtpInput } from "@/features/auth/components/otp-input";
import type { Answer } from "./client";
import { guestApi, type Next, type SignInInfo } from "./client";
import { useLang, words } from "./i18n";
import { GuestShell, StayPicker, StepHeading, TextAction } from "./guest-shell";

type Step =
  | "loading"
  | "invalid"
  | "choose"
  | "email"
  | "code"
  | "name"
  | "request"
  | "sent"
  | "pending"
  | "cooldown"
  | "denied"
  | "member";

const primary =
  "group h-12 w-full rounded-2xl text-[15px] transition-[background-color,scale] active:scale-[0.985]";

/** Where a step's answer leads; a redirect leaves the page for the app. */
export function stepOfNext(next: Next): Step | "redirect" {
  switch (next.next) {
    case "redirect":
      return "redirect";
    case "name":
      return "name";
    case "request":
      return next.status === "pending"
        ? "pending"
        : next.status === "declined"
          ? "cooldown"
          : "request";
    case "denied":
      return "denied";
    case "member_email":
      return "member";
  }
}

/**
 * Signing in to a routed app from outside the lab (/gateway/sign-in?f=…): 「HsuLab 成員」 or
 * 「外部人員」 when both may, then an email, a code (or the emailed link), and the stay. A name or
 * an access request when the app asks for one. Chinese and English.
 */
export function GuestSignInScreen() {
  const f = new URLSearchParams(window.location.search).get("f") ?? "";
  const { lang, toggle } = useLang();
  const t = words[lang];
  const [info, setInfo] = useState<SignInInfo | null>(null);
  const [step, setStep] = useState<Step>("loading");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [stay, setStay] = useState(86_400);
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");
  const [nameRequired, setNameRequired] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const follow = (next: Next) => {
    if (next.next === "redirect") return window.location.assign(next.url);
    if (next.next === "name") setNameRequired(next.required);
    setStep(stepOfNext(next) as Step);
  };

  useEffect(() => {
    void (async () => {
      const answer = await guestApi.info(f);
      if (!answer.ok) return setStep("invalid");
      setInfo(answer.data);
      setStay(answer.data.stay.default);
      // Signed in as a guest already (e.g. a name or a request is still due here).
      if (answer.data.guest && answer.data.audiences.externals) {
        setEmail(answer.data.guest.email);
        const next = await guestApi.proceed(f);
        if (next.ok) return follow(next.data);
      }
      setStep(
        answer.data.audiences.members && answer.data.audiences.externals ? "choose" : "email",
      );
    })();
  }, [f]);

  useEffect(() => {
    if (resendAt <= Date.now()) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

  const language = lang === "zh" ? "zh-tw" : "en";
  const signInCheck = useChallenge("guest_sign_in", language);
  const requestCheck = useChallenge("access_request", language);

  /** A refused step in words; a limit says how long to wait when the server says. */
  const refusal = (answer: Extract<Answer<unknown>, { ok: false }>) => {
    if (answer.error === "challenge_required") return t.challengeFailed;
    if (answer.status === 429 && answer.retryAfter) return t.tooManyWait(answer.retryAfter);
    return failure(answer.error, answer.remaining);
  };
  const failure = (error: string, remaining?: number) =>
    ({
      invalid_code: t.wrongCode(remaining ?? 0),
      code_expired: t.expiredCode,
      too_many_attempts: t.tooMany,
      rate_limited: t.tooMany,
      invalid_email: t.invalidEmail,
      mail_unavailable: t.mailUnavailable,
      invalid_flow: t.invalidFlow,
      network: t.network,
    })[error] ?? t.network;

  async function run<T>(action: () => Promise<T>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      return await action();
    } finally {
      setBusy(false);
    }
  }
  const send = () =>
    run(async () => {
      const answer = await guestApi.start(f, email.trim(), await signInCheck.headers());
      if (!answer.ok) return setError(refusal(answer));
      setCode("");
      setResendAt(Date.now() + answer.data.resendAfter * 1000);
      setNow(Date.now());
      setStep("code");
    });
  const verify = () =>
    run(async () => {
      const answer = await guestApi.verify(f, code, stay);
      if (!answer.ok) return setError(refusal(answer));
      follow(answer.data);
    });
  const saveName = (value: string | null) =>
    run(async () => {
      const answer = await guestApi.proceed(f, value);
      if (!answer.ok) return setError(failure(answer.error));
      if (answer.data.next === "name") return setError(t.nameTitle);
      follow(answer.data);
    });
  const sendRequest = () =>
    run(async () => {
      const answer = await guestApi.request(
        f,
        message.trim() || null,
        await requestCheck.headers(),
      );
      if (!answer.ok)
        return setError(answer.error === "request_cooldown" ? t.requestCooldown : refusal(answer));
      setStep("sent");
    });

  const submit = (action: () => unknown) => (event: FormEvent) => {
    event.preventDefault();
    void action();
  };
  const app = info?.app.name ?? "";
  const skip = info?.optional && (
    <div className="mt-6 text-center">
      <TextAction onClick={() => window.location.assign(info.returnUrl)}>{t.skip}</TextAction>
    </div>
  );
  const errorLine = error && (
    <p role="alert" className="mt-3 text-sm text-destructive">
      {error}
    </p>
  );
  const memberButton = (label: ReactNode, hint?: string) =>
    info && (
      <Button
        className={`${primary} mt-8`}
        onClick={() => window.location.assign(info.memberLoginUrl)}
      >
        <PasskeyIcon className="size-[18px]" />
        {label}
        {hint && <span className="sr-only">{hint}</span>}
      </Button>
    );

  let body: ReactNode;
  switch (step) {
    case "loading":
      body = (
        <output className="flex flex-col items-center gap-4 py-16 text-sm text-muted-foreground">
          <Loader2 className="size-5 animate-spin" />
        </output>
      );
      break;
    case "invalid":
      body = <StepHeading title={t.invalidFlow} />;
      break;
    case "choose":
      body = (
        <>
          <StepHeading title={t.signInTo(app)} line={info?.welcomeText} />
          <div className="mt-8 grid gap-3">
            <ChoiceButton
              icon={<UsersRound />}
              title={t.member}
              hint={t.memberHint}
              onClick={() => window.location.assign(info!.memberLoginUrl)}
            />
            <ChoiceButton
              icon={<UserRound />}
              title={t.external}
              hint={t.externalHint}
              onClick={() => setStep("email")}
            />
          </div>
          {info?.contactEmail && (
            <p className="mt-6 text-xs text-muted-foreground">{t.contact(info.contactEmail)}</p>
          )}
          {skip}
        </>
      );
      break;
    case "email":
      body = (
        <form onSubmit={submit(send)}>
          {signInCheck.element}
          <StepHeading
            title={info?.audiences.members ? t.emailTitle : t.signInTo(app)}
            line={info?.audiences.members ? t.emailHint : (info?.welcomeText ?? t.emailHint)}
          />
          <div className="relative mt-8">
            <Mail
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              type="email"
              required
              maxLength={254}
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder={t.emailPlaceholder}
              aria-label={t.emailTitle}
              autoComplete="email"
              className="h-12 rounded-2xl bg-card pl-11"
            />
          </div>
          {errorLine}
          <Button
            type="submit"
            disabled={busy || !email.includes("@")}
            className={`${primary} mt-4`}
          >
            {busy && <Loader2 className="animate-spin" />}
            {t.send}
          </Button>
          <div className="mt-6 flex justify-between gap-4">
            {info?.audiences.members ? (
              <TextAction onClick={() => setStep("choose")}>{t.back}</TextAction>
            ) : (
              <span />
            )}
            {info?.optional && (
              <TextAction onClick={() => window.location.assign(info.returnUrl)}>
                {t.skip}
              </TextAction>
            )}
          </div>
          {info?.contactEmail && (
            <p className="mt-6 text-xs text-muted-foreground">{t.contact(info.contactEmail)}</p>
          )}
        </form>
      );
      break;
    case "code": {
      const wait = Math.max(0, Math.ceil((resendAt - now) / 1000));
      body = (
        <form onSubmit={submit(verify)}>
          {/* Resend asks again from here. */}
          {signInCheck.element}
          <StepHeading title={t.checkTitle} line={t.checkHint(email.trim(), app)} />
          <div className="mt-8">
            <OtpInput
              id="guest-code"
              length={6}
              value={code}
              onChange={setCode}
              label={t.codeLabel}
              invalid={Boolean(error)}
              disabled={busy}
            />
          </div>
          {errorLine}
          {info && <StayPicker t={t} choices={info.stay.choices} value={stay} onChange={setStay} />}
          <Button type="submit" disabled={busy || code.length < 6} className={`${primary} mt-5`}>
            {busy && <Loader2 className="animate-spin" />}
            {t.continue}
            {!busy && (
              <ArrowRight className="-ml-1 transition-transform group-hover:translate-x-0.5" />
            )}
          </Button>
          <p className="mt-4 text-xs text-muted-foreground">{t.linkTip}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t.noCode}</p>
          <div className="mt-6 flex justify-between gap-4">
            <TextAction
              onClick={() => {
                setStep("email");
                setError("");
              }}
            >
              {t.otherEmail}
            </TextAction>
            <TextAction disabled={wait > 0 || busy} onClick={() => void send()}>
              {wait > 0 ? t.resendIn(wait) : t.resend}
            </TextAction>
          </div>
        </form>
      );
      break;
    }
    case "name":
      body = (
        <form onSubmit={submit(() => saveName(name.trim()))}>
          <StepHeading title={t.nameTitle} line={t.nameHint(app)} />
          <Input
            required
            maxLength={80}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={t.namePlaceholder}
            aria-label={t.namePlaceholder}
            autoComplete="name"
            className="mt-8 h-12 rounded-2xl bg-card px-4"
          />
          {errorLine}
          <Button type="submit" disabled={busy || !name.trim()} className={`${primary} mt-4`}>
            {t.continue}
          </Button>
          {!nameRequired && (
            <div className="mt-6 text-center">
              <TextAction onClick={() => void saveName(null)} disabled={busy}>
                {t.skipName}
              </TextAction>
            </div>
          )}
        </form>
      );
      break;
    case "request":
      body = (
        <form onSubmit={submit(sendRequest)}>
          {requestCheck.element}
          <StepHeading title={t.requestTitle(app)} line={t.requestHint} />
          <label className="mt-8 block">
            <span className="mb-2 block text-xs font-medium text-muted-foreground">
              {t.messageLabel}
            </span>
            <textarea
              value={message}
              maxLength={500}
              rows={3}
              onChange={(event) => setMessage(event.target.value)}
              className="w-full resize-none rounded-2xl border border-input bg-card px-4 py-3 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </label>
          {errorLine}
          <Button type="submit" disabled={busy} className={`${primary} mt-4`}>
            {t.sendRequest}
          </Button>
          {skip}
        </form>
      );
      break;
    case "sent":
    case "pending":
      body = (
        <>
          <StepHeading
            title={t.requestTitle(app)}
            line={step === "sent" ? t.requestSent(email) : t.requestPending(email)}
          />
          {skip}
        </>
      );
      break;
    case "cooldown":
      body = <StepHeading title={t.requestTitle(app)} line={t.requestCooldown} />;
      break;
    case "denied":
      body = (
        <>
          <StepHeading
            title={t.denied(app)}
            line={info?.contactEmail ? t.contact(info.contactEmail) : undefined}
          />
          {skip}
        </>
      );
      break;
    case "member":
      body = (
        <>
          <StepHeading title={t.memberEmail} />
          {memberButton(t.useMember)}
        </>
      );
      break;
  }
  return (
    <GuestShell step={step} lang={lang} t={t} onLang={toggle}>
      {body}
    </GuestShell>
  );
}

function ChoiceButton({
  icon,
  title,
  hint,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  hint: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-4 rounded-2xl bg-card px-4 py-4 text-left shadow-[0_1px_2px_rgb(0_0_0/0.04)] transition-[background-color,scale] hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:scale-[0.99] [&_svg]:size-5"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-muted text-foreground/80">
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[15px] font-medium">{title}</span>
        <span className="block text-[13px] text-muted-foreground">{hint}</span>
      </span>
      <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}
