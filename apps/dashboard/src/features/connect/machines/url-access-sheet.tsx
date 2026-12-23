import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { Footnote, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { isConnectError } from "../api/request";
import { useConnectRefresh } from "../lib/query";
import { CeremonyCancelled } from "../signing/ceremony";
import type { Review as PolicyReview } from "../signing/describe";
import { PasskeyGate } from "../signing/passkey-gate";
import { namesFor } from "./names";
import { meshNames } from "./mesh-rules";
import { MeshReview } from "./mesh-review";
import {
  BrowserRefused,
  chooseOwnerMachines,
  ownerMachines,
  passkeyPrompts,
  planUrlAccess,
  signUrlAccess,
  urlSigningIO,
  type Signed,
  type UrlPlan,
} from "./url-access-sign";
import type { UrlTarget } from "./url-access";

const io = urlSigningIO(namesFor);

const ReviewSection = ({ review }: { review: PolicyReview }) => (
  <>
    <Section
      caption={review.sentence.map((phrase) => phrase.text).join("")}
      footer={[review.note, ...review.also].filter(Boolean).join(" ") || undefined}
    >
      {review.rows.length > 0 ? (
        review.rows.map((row) => (
          <ValueRow key={row.label} label={row.label} value={row.value} stack="auto" />
        ))
      ) : (
        <ValueRow label="對外網址" value="允許" />
      )}
    </Section>
    {review.risks.map((risk) => (
      <Footnote key={risk}>{risk}</Footnote>
    ))}
  </>
);

type Props = { target: UrlTarget; onClose: () => void; onDone: () => void };

/**
 * Both documents on one screen before the first signature, then one press per Passkey prompt.
 * Every failure reads the machine again, so what is shown is always what is still missing.
 */
export function UrlAccessSheet(props: Props) {
  return (
    <PasskeyGate purpose="開放網址" onCancel={props.onClose}>
      <Review {...props} />
    </PasskeyGate>
  );
}

function Review({ target, onClose, onDone }: Props) {
  const [plan, setPlan] = useState<UrlPlan | null>(null);
  const [failed, setFailed] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  // The first of two signatures is in: the button now asks for the second.
  const [second, setSecond] = useState(false);
  const signed = useRef<Signed>({});
  const round = useRef(0);
  const refresh = useConnectRefresh();
  const client = useQueryClient();
  const done = useRef(onDone);
  useEffect(() => {
    done.current = onDone;
  });

  const load = useCallback(
    async (session = true) => {
      const mine = ++round.current;
      signed.current = {};
      setSecond(false);
      setPlan(null);
      setFailed("");
      try {
        const next = await planUrlAccess(target, namesFor, { session });
        if (mine !== round.current) return;
        // Someone finished it meanwhile (another tab, the CLI).
        if (!next.missing.length) return done.current();
        setPlan(next);
      } catch (failure) {
        if (mine === round.current) setFailed(errorMessage(failure, "暫時無法準備簽署內容。"));
      }
    },
    [target],
  );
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
    const pending = signUrlAccess(plan, signed.current, io);
    setBusy(true);
    void pending
      .then(
        (step) => {
          if (step === "done") {
            void refresh();
            // The page that opens next must not start from what was read before the signature.
            client.removeQueries({ queryKey: ["connect", "url-facts"], type: "inactive" });
          }
          if (mine !== round.current) return;
          if (step === "more") setSecond(true);
          else done.current();
        },
        (failure: unknown) => {
          if (mine !== round.current) return;
          // Nothing was sent; the button still asks for the same signature.
          if (failure instanceof CeremonyCancelled) return;
          setNote(
            isConnectError(failure) && failure.httpStatus === 409
              ? "設定剛被更新，請再確認一次。"
              : errorMessage(failure, "沒有完成，請再試一次。"),
          );
          // Connect may have taken the first document: only what is left is shown again.
          void refresh();
          const refused =
            failure instanceof BrowserRefused ||
            (isConnectError(failure) && failure.code === "signer_not_in_previous_set");
          void load(!refused);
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
  const proposed = plan?.mesh && ownerMachines(plan.mesh.policy.grants);
  return (
    <EditSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title="開放網址"
      info="機器只接受你簽署的變更。允許後，網址閘道才能連到這個連接埠；誰能開啟網址在應用的「存取」設定。"
      description={plan ? `${plan.machine.name} · ${plan.service}（${plan.port}）` : target.service}
      busy={busy}
      disabled={!plan}
      error={note || undefined}
      submitLabel={
        !plan || prompts === 1
          ? "用 Passkey 確認"
          : prompts === 0
            ? "簽署"
            : `用 Passkey 確認（${second ? 2 : 1}／2）`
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
            {plan.policy && <ReviewSection review={plan.policy.prepared.review} />}
            {plan.mesh && first && (
              <Section
                caption="加入 Mesh 網路"
                info="Mesh 是 HsuLab 機器之間的內部網路。第一次開放網址時，機器會一起加入。"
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
              <Section footer="機器資料有更新，下面的連線都要重新確認才會生效。">
                <ValueRow label="機器" value={plan.machine.name} />
              </Section>
            )}
            {plan.mesh && (
              <MeshReview
                before={plan.mesh.policy.grants}
                after={plan.mesh.grants}
                names={meshNames(plan.machine)}
                first={first}
              />
            )}
          </>
        )}
      </PageState>
    </EditSheet>
  );
}
