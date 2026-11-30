import { Check, Fingerprint, Loader2, Lock, TriangleAlert } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { toast } from "sonner";
import { InfoTip } from "@/components/info-tip";
import { DataState, Notice } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Applied } from "../api/client";
import type { SignState } from "./use-signing";

/**
 * The last step of a sheet that changes access (proposal §3): what will be signed as one
 * sentence, the details, any high-risk consequence above it, and the document fingerprint the
 * machines' native notices show too. Rendered from the exact document, never from the form.
 */
export function SigningReview({
  state,
  fingerprint,
  machine,
  onRetry,
}: {
  state: SignState;
  fingerprint: string[];
  machine: string;
  onRetry: () => void;
}) {
  if (state.phase === "preparing") return <DataState status="loading" onRetry={onRetry} rows={2} />;
  if (state.phase === "error" && !state.prepared)
    return <DataState status="error" message={state.message} onRetry={onRetry} />;
  const prepared = state.phase === "error" ? state.prepared! : state.prepared;
  const { review } = prepared;
  const fresh = state.phase === "ready" ? state.fresh : undefined;
  const isFresh = (line: string) => fresh?.has(line) ?? false;
  const sentence = review.sentence.map((phrase) => phrase.text).join("");
  return (
    <div className="grid gap-5">
      {state.phase === "ready" && state.note === "conflict" && (
        <Notice tone="warning">
          {machine} 的設定剛被更新（v{review.to - 1}）。下面是包含你這次變更的新版本，請重新確認。
        </Notice>
      )}
      {review.to > 0 && (
        <p className="text-[12px] text-muted-foreground tabular-nums">
          {review.from > 0 ? `v${review.from} → v${review.to}` : `v${review.to}`}
        </p>
      )}
      {review.risks.length > 0 && (
        <ul aria-label="需要注意" className="grid gap-1.5">
          {review.risks.map((risk) => (
            <li
              key={risk}
              className="flex gap-2.5 rounded-xl bg-warning-soft px-3.5 py-2.5 text-[14px] leading-relaxed text-warning"
            >
              <TriangleAlert className="mt-[3px] size-4 shrink-0" aria-hidden />
              <span>{risk}</span>
            </li>
          ))}
        </ul>
      )}
      <p id="signing-sentence" className="text-[17px] leading-relaxed text-pretty">
        {review.sentence.map((phrase, index) =>
          phrase.strong ? (
            <strong key={index} className="font-semibold text-warning">
              {phrase.text}
            </strong>
          ) : (
            <span key={index}>{phrase.text}</span>
          ),
        )}
        {isFresh(sentence) && <FreshMark />}
      </p>
      {review.rows.length > 0 && (
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-[14px]">
          {review.rows.map((row) => (
            <div key={row.label} className="contents">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className={cn("m-0 break-words", row.tone === "warn" && "text-warning")}>
                {row.value}
                {isFresh(`${row.label}${row.value}`) && <FreshMark />}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {review.also.length > 0 && (
        <section aria-label="同一版也包含" className="grid gap-1.5">
          <h3 className="text-[12px] font-medium text-muted-foreground">同一版也包含</h3>
          <ul className="grid gap-1 text-[14px]">
            {review.also.map((line) => (
              <li key={line} className="flex gap-2.5">
                <span
                  aria-hidden
                  className="mt-[0.6em] size-1.5 shrink-0 rounded-full bg-foreground/40"
                />
                <span>
                  {line}
                  {isFresh(line) && <FreshMark />}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="flex flex-wrap items-center gap-x-2 text-[13px] text-muted-foreground">
        <Fingerprint className="size-4" aria-hidden />
        指紋
        <span className="font-mono text-foreground tabular-nums">{fingerprint.join(" ")}</span>
        <InfoTip label="指紋">
          這組字由簽署內容算出。你其他機器跳出的系統通知會顯示同樣的字。
        </InfoTip>
      </p>
      {state.phase === "ready" && state.note === "cancelled" && (
        <output className="text-[14px] text-muted-foreground">已取消，沒有任何變更。</output>
      )}
      {state.phase === "error" && (
        <Notice tone="error">
          {state.message}
          {state.notInChain && (
            <>
              {" "}
              <a href="/security/signing" className="underline underline-offset-4">
                加入簽名裝置
              </a>
            </>
          )}
        </Notice>
      )}
    </div>
  );
}

function FreshMark() {
  return (
    <span className="ml-1.5 rounded-full bg-accent px-1.5 py-0.5 align-[1px] text-[11px] font-medium text-accent-foreground">
      新
    </span>
  );
}

const buttonLabel = (state: SignState, label: string) =>
  state.phase === "waiting"
    ? "等待 Passkey…"
    : state.phase === "uploading"
      ? "上傳中…"
      : state.phase === "done"
        ? state.applied && state.applied.applied !== "machine"
          ? "已簽署"
          : "已生效"
        : label;

/** The label changes in place; under reduced motion it simply swaps. */
function MorphLabel({ text }: { text: string }) {
  const reduced = useReducedMotion();
  return (
    <AnimatePresence mode="popLayout" initial={false}>
      <motion.span
        key={text}
        initial={reduced ? false : { opacity: 0, y: 6, filter: "blur(2px)" }}
        animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
        exit={reduced ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -6 }}
        transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        className="inline-block"
      >
        {text}
      </motion.span>
    </AnimatePresence>
  );
}

/** 返回 and the signing button, with the passkey hint under it. */
export function SignFooter({
  state,
  label = "簽署並生效",
  onBack,
  onSign,
  backLabel = "返回",
}: {
  state: SignState;
  label?: string;
  onBack: () => void;
  onSign: () => void;
  backLabel?: string;
}) {
  const busy = state.phase === "waiting" || state.phase === "uploading";
  return (
    <div className="grid gap-1.5">
      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          className="h-11 rounded-full"
          disabled={busy || state.phase === "done"}
          onClick={onBack}
        >
          {backLabel}
        </Button>
        <SignButton state={state} label={label} onSign={onSign} />
      </div>
      <p className="text-right text-[12px] text-muted-foreground">{passkeyHint}</p>
    </div>
  );
}

export const passkeyHint = "會要求 Touch ID、Windows Hello 或安全金鑰";

/** The signing button: its label follows the state (等待 Passkey…, 上傳中…, 已生效). */
export function SignButton({
  state,
  label = "簽署並生效",
  onSign,
  className = "h-11 min-w-36 rounded-full",
}: {
  state: SignState;
  label?: string;
  onSign: () => void;
  className?: string;
}) {
  const busy = state.phase === "waiting" || state.phase === "uploading";
  return (
    <Button
      type="button"
      className={className}
      disabled={state.phase !== "ready"}
      aria-describedby="signing-sentence"
      aria-busy={busy || undefined}
      onClick={onSign}
    >
      {busy ? (
        <Loader2 className="animate-spin" aria-hidden />
      ) : state.phase === "done" ? (
        <Check aria-hidden />
      ) : (
        <Lock aria-hidden />
      )}
      <MorphLabel text={buttonLabel(state, label)} />
    </Button>
  );
}

let toldAboutNotices = false;

/**
 * After a signed change: 「已生效」 with a 10-second 復原 once the daemon acknowledged the version
 * (`appliedPolicyVersion`), 「上線後生效」 while it is offline, or 「等待確認」 when it has not
 * answered yet. Undo is a revoke, so it needs no signature.
 */
export function announceApplied({
  machine,
  applied,
  undo,
}: {
  machine: string;
  applied: Applied | void;
  undo?: () => Promise<void>;
}) {
  const state = applied?.applied ?? "machine";
  const description = toldAboutNotices
    ? undefined
    : "你其他已加入的機器會跳出系統通知，可直接撤銷。";
  toldAboutNotices = true;
  const title =
    state === "queued"
      ? `已簽署 · ${machine} 上線後生效`
      : state === "sent"
        ? `已簽署 · 等待 ${machine} 確認`
        : `已生效 · ${machine}`;
  toast.success(title, {
    description,
    duration: 10_000,
    action: undo
      ? {
          label: "復原",
          onClick: () => {
            void undo().then(
              () => toast.success("已復原"),
              () => toast.error("復原失敗，請到存取與分享結束這項存取。"),
            );
          },
        }
      : undefined,
  });
}
