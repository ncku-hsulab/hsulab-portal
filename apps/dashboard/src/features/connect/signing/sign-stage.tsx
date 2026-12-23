import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { PenLine, Smartphone, TriangleAlert } from "lucide-react";
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import type { Applied } from "../api/client";
import type { Envelope } from "./ceremony";
import type { Review } from "./describe";
import { useLiveApplied } from "./live-applied";
import { useSigning, type Prepared, type SignState } from "./use-signing";
import { DocLink } from "@/features/docs/doc-link";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import {
  Ceremony,
  passkeyWaiting,
  type QuietAction,
  type StagePhase,
} from "@ncku-hsulab/ui/full-screen";
import { SignedFingerprint } from "@/features/connect/lib/ceremony-hero";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import { enableSigningHref, useSignInPasskeyToEnable } from "../session/sign-in-passkey";

/*
 * The signing step of any ceremony: the document as one plain sentence, what else it does, the
 * fingerprint behind 技術細節, and one 「用 Passkey …」. Waiting shows the passkey prompt; the
 * result is the seal and 完成 (or the host's own result screen, `showResult={false}`).
 */

/**
 * The result's title: where the signed version stands on the machine. Short, so it never wraps
 * around a long machine name; the line under it names the machine. "sent" is the daemon
 * applying it by itself (nothing to approve there), followed until it reports (2026-12-06).
 */
export function resultTitle(applied: Applied | void, fallback = "已簽署") {
  if (!applied) return fallback;
  if (applied.applied === "queued") return "上線後生效";
  if (applied.applied === "sent") return "套用中…";
  return "已生效";
}

/** Under a "sent" result that is taking long: leaving is fine. */
export const SLOW_APPLY_LINE = "機器還沒回報，可以先離開，套用後會在機器頁更新。";

/**
 * The rows worth showing under the sentence: the ones that add something. A row whose value
 * the sentence already says is left out (the critique's "said twice"). Pure, for tests.
 */
export function extraRows(review: Pick<Review, "sentence" | "rows">) {
  const sentence = review.sentence.map((phrase) => phrase.text).join("");
  return review.rows.filter((row) => {
    if (sentence.includes(row.value)) return false;
    // 「7 天，到 12 月 7 日（週一）18:08 自動結束」 when the sentence already ends 「到 … 為止」.
    const end = row.value
      .replace(/^[^，]*，/, "")
      .replace(/自動結束$/, "")
      .trim();
    return !(end.startsWith("到 ") && sentence.includes(end));
  });
}

/** 「用 Passkey 加入」 from the old 「簽署並加入」 labels; plain 「簽署」 by default. */
export function signVerb(label?: string) {
  const verb = (label ?? "")
    .replace(/^用 Passkey /, "")
    .replace(/^簽署並/, "")
    .trim();
  return !verb || verb === "生效" || verb === "簽署並生效" ? "簽署" : verb;
}

const isBusy = (state: SignState) =>
  state.phase === "waiting" || state.phase === "uploading" || state.phase === "elsewhere";

/** What the waiting screen says: a Passkey prompt, this browser signing, or another device. */
export function signWaiting(
  state: SignState,
  signer: "session" | "passkey" | undefined,
  cancel?: () => void,
) {
  if (state.phase === "elsewhere")
    return {
      title: "在另一台裝置核准",
      hint: "已通知你登入中的裝置與 hsulab approve",
      icon: <Smartphone className="size-8" strokeWidth={1.7} />,
      ...(cancel && { cancel: { label: "取消", onClick: cancel } }),
    };
  if (state.phase === "uploading" || signer === "session")
    return { ...passkeyWaiting(true), icon: <PenLine className="size-8" strokeWidth={1.7} /> };
  return passkeyWaiting(false);
}

export function SignStage({
  eyebrow,
  machine,
  hero,
  prepare,
  submit,
  signLabel,
  doneTitle,
  showResult = true,
  backLabel = "取消",
  onBack,
  quiet = [],
  onFinish,
  onBusy,
  exitRef,
  title,
  lead,
  actionLabel,
  stepKey = "sign",
  enterFrom,
  still,
  technical = true,
  children,
}: {
  eyebrow?: ReactNode;
  /** The machine (or 「你的帳號」) the document is for, for the result line. */
  machine: string;
  hero: (phase: StagePhase) => ReactNode;
  /** Builds the signing input; called once (and again after a 409). */
  prepare: () => Promise<Prepared>;
  submit: (envelope: Envelope) => Promise<Applied | void>;
  signLabel?: string;
  doneTitle?: string;
  /** false when the host shows its own result: `onFinish` runs as soon as it is uploaded. */
  showResult?: boolean;
  backLabel?: string;
  onBack: () => void;
  /** The host's own answers beside the signature (「不一樣」 on a compare step). */
  quiet?: QuietAction[];
  onFinish: (applied: Applied | void) => void;
  onBusy?: (busy: boolean) => void;
  /** For an overlay host: what Esc does now (the exit, or 完成 on the result). */
  exitRef?: { current: () => void };
  /** The host's own heading (a bootstrap or compare step); the document's sentence moves to the lead. */
  title?: ReactNode;
  lead?: ReactNode;
  /** The primary action's whole label, instead of 「用 Passkey …」. */
  actionLabel?: string;
  stepKey?: string;
  enterFrom?: "right" | "left";
  /** Replaces a same-layout placeholder already on screen: no enter motion. */
  still?: boolean;
  /**
   * 技術細節 (the signature's fingerprint) and the review's rows and risks. Off on a compare screen
   * (2026-12-06): its title, one line and the words are the whole decision; another device that
   * approves still gets the full review.
   */
  technical?: boolean;
  /** Extra details of the host (above the document's own). */
  children?: ReactNode;
}) {
  // Fixed for this review: the inputs at the moment the step opened.
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- built once per step
  const preparer = useMemo(() => prepare, []);
  const signing = useSigning(preparer, submit);
  const { state } = signing;
  const busy = isBusy(state) || (state.phase === "done" && !showResult);
  const finishRef = useRef(onFinish);
  useEffect(() => {
    finishRef.current = onFinish;
    if (exitRef)
      exitRef.current = state.phase === "done" ? () => finishRef.current(state.applied) : onBack;
  });
  useEffect(() => onBusy?.(busy), [busy, onBusy]);
  useEffect(() => {
    if (state.phase === "done" && !showResult) finishRef.current(state.applied);
  }, [state, showResult]);

  const prepared = "prepared" in state ? state.prepared : undefined;
  const review = prepared?.review;
  // This browser's key signs with no prompt: the button is a plain verb, no Passkey mark.
  const bySession = state.phase === "ready" && state.signer === "session";
  const lastSigner = useRef<"session" | "passkey" | undefined>(undefined);
  if (state.phase === "ready") lastSigner.current = state.signer;
  const phase: StagePhase =
    state.phase === "done" && showResult ? "done" : isBusy(state) ? "waiting" : "idle";
  // A heading, not a paragraph: no closing 「。」.
  const phrases = review?.sentence.map((phrase, index, all) =>
    index === all.length - 1 ? { ...phrase, text: phrase.text.replace(/。$/, "") } : phrase,
  );
  const sentence = phrases ? (
    phrases.map((phrase, index) =>
      phrase.strong ? (
        <strong key={index} className="font-semibold text-warning">
          {phrase.text}
        </strong>
      ) : (
        <span key={index}>{phrase.text}</span>
      ),
    ) // Preparing: a small spinner in the sentence's place, only past 300 ms (DESIGN.md §6.1).
  ) : (
    <PendingIndicator pending label="正在準備簽署內容" />
  );
  const plain = review?.sentence.map((phrase) => phrase.text).join("");
  const navigate = useNavigate();
  const enableSigning = useSignInPasskeyToEnable(
    state.phase === "ready" && state.note === "not-signer",
  );
  const live = useLiveApplied(state.phase === "done" ? state.applied : undefined);
  const rows = review ? extraRows(review) : [];

  // An error is one line under the action, with its fix when there is one (2026-12-06).
  const problem = state.phase === "error" ? <>{state.message}</> : undefined;
  const notice =
    state.phase === "ready" && state.note === "conflict" ? (
      <Notice tone="warning">{machine} 的設定剛被更新，已換成最新內容，請再確認一次。</Notice>
    ) : state.phase === "ready" && state.note === "cancelled" ? (
      <p className="text-center text-[14px] text-muted-foreground">已取消，沒有任何變更。</p>
    ) : state.phase === "ready" && state.note === "denied" ? (
      <p className="text-center text-[14px] text-muted-foreground">
        另一台裝置拒絕了，沒有任何變更。
      </p>
    ) : state.phase === "ready" && state.note === "not-signer" ? (
      <p className="text-center text-[14px] text-muted-foreground">
        這把 Passkey 還不能簽署，改用其他 Passkey 或裝置。
      </p>
    ) : state.phase === "ready" && state.note === "expired" ? (
      <p className="text-center text-[14px] text-muted-foreground">
        5 分鐘內沒有核准，沒有任何變更。
      </p>
    ) : undefined;

  // Only what is there: an empty details block would still add its spacing.
  const hasDetails =
    Boolean(children) ||
    (state.phase === "preparing" && !title) ||
    Boolean(
      technical && review && (review.risks.length > 0 || rows.length > 0 || review.also.length > 0),
    );
  const details = hasDetails ? (
    <>
      {children}
      {/* A host with its own sentence shows nothing of the document while it is prepared. */}
      {state.phase === "preparing" && !title && (
        <PendingIndicator pending label="正在準備" className="justify-self-center" />
      )}
      {technical && review && review.risks.length > 0 && (
        <ul aria-label="需要注意" className="grid gap-2 text-left">
          {review.risks.map((risk) => (
            <li key={risk} className="flex gap-2.5 text-[14.5px] leading-relaxed text-warning">
              <TriangleAlert className="mt-[3px] size-4 shrink-0" aria-hidden />
              <span>{risk}</span>
            </li>
          ))}
        </ul>
      )}
      {technical && rows.length > 0 && (
        <dl className="mx-auto grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-left text-[14px]">
          {rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className={row.tone === "warn" ? "m-0 text-warning" : "m-0"}>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {technical && review && review.also.length > 0 && (
        <section
          aria-label="同一次簽署也會"
          className="grid gap-1 text-[13.5px] text-muted-foreground"
        >
          <p>同一次簽署也會：</p>
          {review.also.map((line) => (
            <p key={line}>{line}</p>
          ))}
        </section>
      )}
    </>
  ) : undefined;

  return (
    <Ceremony
      phase={phase}
      stepKey={stepKey}
      enterFrom={enterFrom}
      still={still}
      // An eyebrow that says what the title says is dropped (「建立簽名鏈」 twice).
      eyebrow={
        !title && typeof eyebrow === "string" && plain?.replace(/。$/, "") === eyebrow
          ? undefined
          : eyebrow
      }
      hero={hero(phase)}
      title={title ?? sentence}
      lead={title ? (lead ?? (review ? plain : undefined)) : (lead ?? review?.note)}
      technical={
        !technical ? undefined : (
          <>
            {prepared ? (
              <SignedFingerprint words={prepared.words} notice={prepared.notice} />
            ) : state.phase === "preparing" ? (
              // Holds the row while the document is prepared, so nothing moves when it is ready.
              <p className="text-[13px]">
                <PendingIndicator pending label="正在準備簽署內容" />
              </p>
            ) : undefined}
            <p>
              <DocLink topic="connect-signing" section="mechanism" />
            </p>
          </>
        )
      }
      notice={notice}
      problem={problem}
      action={{
        label:
          state.phase === "error"
            ? "重新準備"
            : bySession
              ? signVerb(signLabel)
              : (actionLabel ?? `用 Passkey ${signVerb(signLabel)}`),
        icon: state.phase === "error" || bySession ? undefined : <PasskeyIcon aria-hidden />,
        disabled: state.phase !== "ready" && state.phase !== "error",
        onClick: state.phase === "error" ? signing.retry : signing.sign,
      }}
      quiet={
        state.phase === "elsewhere"
          ? [{ label: "取消", onClick: signing.stopElsewhere }]
          : [
              ...quiet,
              // Without a Passkey here (or without this browser's key), another device signs.
              ...(state.phase === "ready" && state.prepared.documentKind
                ? [{ label: "用其他裝置核准", onClick: signing.askElsewhere }]
                : []),
              ...(enableSigning
                ? [
                    {
                      label: "開啟這把 Passkey 的簽署",
                      onClick: () => navigate(enableSigningHref(enableSigning.passkeyId)),
                    },
                  ]
                : []),
            ]
      }
      exit={state.phase === "elsewhere" ? signing.stopElsewhere : onBack}
      closeLabel={state.phase === "elsewhere" ? "取消" : backLabel}
      waiting={signWaiting(
        state,
        state.phase === "ready" ? state.signer : lastSigner.current,
        signing.stopElsewhere,
      )}
      done={{
        title: resultTitle(live.applied, doneTitle),
        tone: live.applied?.applied === "sent" ? "pending" : "good",
        line: live.slow ? (
          <>
            {plain}
            <span className="mt-3 block text-[14px] text-balance">{SLOW_APPLY_LINE}</span>
          </>
        ) : (
          plain
        ),
        onDone: () => finishRef.current(live.applied),
      }}
    >
      {details}
    </Ceremony>
  );
}
