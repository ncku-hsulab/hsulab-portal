import { History, RefreshCw, XCircle } from "lucide-react";
import { useState } from "react";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { ActionRow, Section, ValueRow } from "@/components/list";
import { previousEnds, previousWorks, ROTATION_OVERLAP_HOURS } from "./rotation-model";

/**
 * 輪替 on a token's page: the old secret's end while it still works, 立即撤銷舊密鑰, and 輪替.
 * The new secret is shown once by the page's own reveal view.
 */
export function RotationSection({
  previousValidUntil,
  onRotate,
  onRevokePrevious,
  inset,
}: {
  previousValidUntil: string | null;
  /** Inside a sheet. */
  inset?: boolean;
  onRotate: () => Promise<void>;
  /** True when the old secret was revoked (the dialog closes). */
  onRevokePrevious: () => Promise<boolean>;
}) {
  const [rotating, setRotating] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [revoking, setRevoking] = useState(false);
  const previous = previousWorks(previousValidUntil) ? previousValidUntil : null;
  return (
    <>
      <Section
        inset={inset}
        caption="輪替"
        info={`輪替會產生新的密鑰，只顯示一次。舊密鑰再用 ${ROTATION_OVERLAP_HOURS} 小時，讓工具有時間換上新的；再輪替一次，更早的那把會立即失效。`}
        footer={previous ? undefined : `輪替後，舊密鑰還能用 ${ROTATION_OVERLAP_HOURS} 小時。`}
      >
        {previous && (
          <>
            <ValueRow
              icon={History}
              label="舊密鑰"
              value={`${previousEnds(previous)} 失效`}
              tone="warn"
            />
            <ActionRow
              icon={XCircle}
              label="立即撤銷舊密鑰"
              destructive
              onClick={() => setConfirming(true)}
            />
          </>
        )}
        <ActionRow
          icon={RefreshCw}
          label={rotating ? "輪替中…" : "輪替"}
          busy={rotating}
          disabled={rotating}
          onClick={() => {
            setRotating(true);
            void onRotate().finally(() => setRotating(false));
          }}
        />
      </Section>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        destructive
        busy={revoking}
        title="撤銷舊密鑰？"
        description="還在用舊密鑰的工具會立即失去存取。"
        confirmLabel="撤銷"
        onConfirm={() => {
          setRevoking(true);
          void onRevokePrevious()
            .then((done) => done && setConfirming(false))
            .finally(() => setRevoking(false));
        }}
      />
    </>
  );
}
