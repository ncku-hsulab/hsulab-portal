import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { Footnote, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import type { Applied } from "../api/client";
import { isConnectError } from "../api/request";
import { SignedFingerprint } from "../lib/ceremony-hero";
import { useConnectRefresh } from "../lib/query";
import { CeremonyCancelled } from "../signing/ceremony";
import type { Review as PolicyReview } from "../signing/describe";
import { PasskeyGate } from "../signing/passkey-gate";
import { SIGNER_REVOKED } from "./mesh-read";
import { MeshReview } from "./mesh-review";
import {
  accessSigningIO,
  BrowserRefused,
  chooseOwnerMachines,
  nothingLeft,
  ownerMachines,
  passkeyPrompts,
  signAccess,
  type AccessPlan,
  type AccessSigningIO,
  type Signed,
} from "./access-sign";

/** Every line of the machine policy's change: its sentence, its rows, and what else it does. */
function ReviewSection({ review }: { review: PolicyReview }) {
  const sentence = review.sentence.map((phrase) => phrase.text).join("");
  return (
    <>
      <Section
        {...(review.rows.length ? { caption: sentence } : { label: sentence })}
        footer={review.note}
      >
        {review.rows.length > 0 ? (
          review.rows.map((row) => (
            <ValueRow
              key={row.label}
              label={row.label}
              value={row.value}
              tone={row.tone}
              stack="auto"
            />
          ))
        ) : (
          <ValueRow label={sentence} />
        )}
      </Section>
      {review.also.length > 0 && (
        <Section caption="同時">
          {review.also.map((line) => (
            <ValueRow key={line} label={line} />
          ))}
        </Section>
      )}
      {review.risks.map((risk) => (
        <Footnote key={risk}>{risk}</Footnote>
      ))}
    </>
  );
}

/** `signed` is false when both documents said it already; `applied` is the machine policy's. */
export type AccessResult = { signed: boolean; applied?: Applied };

type Load<P extends AccessPlan> = (options: { session: boolean; renew: boolean }) => Promise<P>;

type Props<P extends AccessPlan> = {
  title: string;
  /** What it is for when a Passkey has to be set up first, after 「就能」. */
  purpose: string;
  info?: ReactNode;
  description: string | ((plan: P) => string);
  /** Reads both documents again and says what is still to sign. Stable between renders. */
  load: Load<P>;
  /** Sends the machine policy another way than as a new version (an approved request). */
  uploadPolicy?: AccessSigningIO["uploadPolicy"];
  onClose: () => void;
  onDone: (result: AccessResult) => void;
};

/**
 * Who may reach a machine, signed: both documents on one screen before the first signature, then
 * one press per Passkey prompt. Every failure reads the machine again, so what is shown is always
 * what is still missing.
 */
export function AccessSheet<P extends AccessPlan>(props: Props<P>) {
  return (
    <PasskeyGate purpose={props.purpose} onCancel={props.onClose}>
      <Review {...props} />
    </PasskeyGate>
  );
}

const codeOf = (failure: unknown) => (isConnectError(failure) ? failure.code : undefined);

function Review<P extends AccessPlan>({
  title,
  info,
  description,
  load: read,
  uploadPolicy,
  onClose,
  onDone,
}: Props<P>) {
  const [plan, setPlan] = useState<P | null>(null);
  const [failed, setFailed] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // The first of two signatures is in: the button now asks for the second.
  const [submitted, setSubmitted] = useState(false);
  const [second, setSecond] = useState(false);
  const signed = useRef<Signed>({});
  const result = useRef<AccessResult>({ signed: false });
  const options = useRef({ session: true, renew: false });
  const round = useRef(0);
  const refresh = useConnectRefresh();
  const client = useQueryClient();
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  const load = useCallback(async () => {
    const mine = ++round.current;
    signed.current = {};
    setSecond(false);
    setPlan(null);
    setFailed("");
    try {
      const next = await read(options.current);
      if (mine !== round.current) return;
      // Both documents say it already (another tab or the CLI finished it).
      if (nothingLeft(next)) return done.current(result.current);
      setPlan(next);
    } catch (failure) {
      if (mine === round.current) setFailed(errorMessage(failure, "暫時無法準備簽署內容。"));
    }
  }, [read]);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the plan is known only after the reads
    void load();
    const rounds = round;
    return () => void rounds.current++;
  }, [load]);

  function sign() {
    if (!plan || busy) return;
    const mine = round.current;
    setNote("");
    // Before anything else: the Passkey prompt has to start inside this click.
    const pending = signAccess(
      plan,
      signed.current,
      uploadPolicy ? { ...accessSigningIO, uploadPolicy } : accessSigningIO,
    );
    setBusy(true);
    void pending
      .then(
        (step) => {
          if (step !== "more") {
            result.current = {
              signed: true,
              applied: signed.current.applied ?? result.current.applied,
            };
            void refresh();
            // The page that opens next must not start from what was read before the signature.
            client.removeQueries({ queryKey: ["connect", "url-facts"], type: "inactive" });
          }
          if (mine !== round.current) return;
          if (step === "more") setSecond(true);
          else if (step === "again") {
            setSubmitted(true);
            setNote("");
            void load();
          } else done.current(result.current);
        },
        (failure: unknown) => {
          if (signed.current.applied)
            result.current = { signed: true, applied: signed.current.applied };
          if (mine !== round.current) return;
          // Nothing was sent; the button still asks for the same signature.
          if (failure instanceof CeremonyCancelled) return;
          const code = codeOf(failure);
          // A grant ID that was removed once cannot return: the same share goes under a new one.
          const retired = code === "grant_revoked" || code === "grant_resurrected";
          if (retired && !options.current.renew) options.current.renew = true;
          if (failure instanceof BrowserRefused || code === "signer_not_in_previous_set")
            options.current.session = false;
          setNote(
            retired || (isConnectError(failure) && failure.httpStatus === 409)
              ? "設定剛被更新，請再確認一次。"
              : errorMessage(failure, "沒有完成，請再試一次。"),
          );
          // Connect may have taken the first document: only what is left is shown again.
          void refresh();
          void load();
        },
      )
      .finally(() => setBusy(false));
  }

  async function choose(allowOwner: boolean) {
    if (!plan) return;
    const mine = round.current;
    setBusy(true);
    try {
      const next = await chooseOwnerMachines(plan, allowOwner);
      if (mine === round.current) setPlan(next);
    } finally {
      setBusy(false);
    }
  }

  const prompts = plan ? passkeyPrompts(plan) : 0;
  const first = plan?.mesh?.policy.version === 1;
  const proposed = plan?.mesh && ownerMachines(plan.mesh.before);
  const prepared = plan?.policy?.prepared;
  return (
    <EditSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      info={info}
      description={
        typeof description === "string" ? description : plan ? description(plan) : undefined
      }
      busy={busy}
      disabled={!plan}
      error={note || undefined}
      submitLabel={
        !plan
          ? "準備中"
          : plan.later
            ? plan.policy?.session
              ? "儲存機器設定"
              : "確認機器設定"
            : prompts === 0
              ? "儲存設定"
              : prompts === 1
                ? plan.mesh
                  ? "確認連線規則"
                  : "用 Passkey 確認"
                : second
                  ? "確認連線規則（2／2）"
                  : "確認機器權限（1／2）"
      }
      onSubmit={sign}
    >
      <PageState
        status={failed ? "error" : plan ? "ready" : "loading"}
        message={failed || undefined}
        onRetry={() => void load()}
        skeleton={<ListSkeleton variant="value" caption rows={3} />}
      >
        {plan && (
          <>
            {submitted && !plan.policy && plan.mesh && (
              <Footnote>機器設定已送出。這次只需確認 Mesh 連線規則。</Footnote>
            )}
            {plan.policy?.session && (
              <Footnote>
                這台瀏覽器已獲授權，可代簽這次機器設定。{plan.mesh ? "連線規則仍需 Passkey。" : ""}
              </Footnote>
            )}
            {prompts === 2 && !plan.later && (
              <output className="mb-4 block px-4 text-sm">
                {second
                  ? "2／2　第一份已簽，尚未送出。用 Passkey 確認連線規則後一起送出。"
                  : "1／2　確認誰能使用這台機器及登入帳號。下一步確認 Mesh 連線規則。"}
              </output>
            )}
            {prepared && <ReviewSection review={prepared.review} />}
            {plan.mesh && first && (
              <Section
                caption="加入 Mesh 網路"
                info="Mesh 是已加入 Connect 的機器之間的內部網路。"
                footer="這台機器會加入 Mesh 網路，並允許下面列出的所有連線。"
              >
                {proposed ? (
                  <ToggleRow
                    label="我的其他機器"
                    detail="可以連到這台機器的所有連接埠"
                    checked={Boolean(ownerMachines(plan.mesh.grants))}
                    disabled={second}
                    onChange={(value) => void choose(value)}
                  />
                ) : (
                  <ValueRow label="機器" value={plan.machine.name} />
                )}
              </Section>
            )}
            {plan.mesh && plan.renewed && (
              <Section
                footer={`${plan.signerRevoked ? SIGNER_REVOKED : "機器資料有更新"}，下面的連線都要重新確認才會生效。`}
              >
                <ValueRow label="機器" value={plan.machine.name} />
              </Section>
            )}
            {plan.mesh && (
              <MeshReview
                before={plan.mesh.policy.grants}
                after={plan.mesh.grants}
                names={plan.names}
                first={first}
              />
            )}
            {plan.later && <Footnote>儲存後會接著列出要開放的連線，再確認一次。</Footnote>}
            {prepared?.notice && prepared.words && (
              <div className="px-4 pb-4">
                <SignedFingerprint words={prepared.words} notice />
              </div>
            )}
          </>
        )}
      </PageState>
    </EditSheet>
  );
}
