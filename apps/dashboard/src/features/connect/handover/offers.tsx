import { useState } from "react";
import { ActionRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { acceptAuthority, declineAuthority, listOfferedAuthority } from "../api/authority";
import type { AuthorityChange } from "../api/types";
import { STREAM_DOWN_REFRESH_MS, useConnect, useConnectRefresh } from "../lib/query";
import { SigningSheet } from "../signing/signing-sheet";
import { handoverFailure } from "./document";
import { acceptPreparer } from "./prepare";

/**
 * Machines offered to me (PROTOCOL.md 12.1b), in the 待我核准 inbox. 接受 is a Passkey signature
 * from my own chain; 婉拒 tells the proposer at once. Nothing on the machine changes until the
 * current signer completes it.
 */
export function AuthorityOffers() {
  const refresh = useConnectRefresh();
  const [offers, reload] = useConnect(["authority-offers"], listOfferedAuthority, {
    fallbackMs: STREAM_DOWN_REFRESH_MS,
  });
  const [accepting, setAccepting] = useState<AuthorityChange | null>(null);
  const [error, setError] = useState("");
  if (offers.status !== "ready" || offers.value.length === 0) return null;

  async function decline(change: AuthorityChange) {
    setError("");
    try {
      await declineAuthority(change.machineId, change.id);
      refresh();
      reload();
    } catch (failure) {
      setError(handoverFailure(failure, "暫時無法婉拒，這台機器沒有任何變更。"));
    }
  }

  return (
    <>
      <Section caption="轉交給你的機器" footer="接受後還要由目前的擁有者完成簽署，機器才會改變。">
        {offers.value.map((change) => (
          <OfferRows
            key={change.id}
            change={change}
            onAccept={() => setAccepting(change)}
            onDecline={() => decline(change)}
          />
        ))}
      </Section>
      {error && <Notice tone="error">{error}</Notice>}
      <SigningSheet
        open={accepting !== null}
        onOpenChange={(open) => !open && setAccepting(null)}
        title="接受移交"
        machine={accepting?.machineName ?? "機器"}
        link="收件匣"
        doneTitle="已接受"
        prepare={() =>
          acceptPreparer(
            accepting?.machineName ?? "機器",
            accepting!,
            accepting!.target.userId ?? "",
          )
        }
        submit={(envelope) =>
          acceptAuthority(accepting!.machineId, accepting!.id, envelope).then(() => undefined)
        }
        onDone={() => {
          refresh();
          reload();
        }}
      />
    </>
  );
}

function OfferRows({
  change,
  onAccept,
  onDecline,
}: {
  change: AuthorityChange;
  onAccept: () => void;
  onDecline: () => void;
}) {
  const name = change.machineName ?? "機器";
  return (
    <>
      <ValueRow
        label={`${name} 要轉交給你`}
        value={change.previousOwner === "keep" ? "原擁有者保留為成員" : "原擁有者會被移除"}
      />
      <ActionRow label="接受" onClick={onAccept} />
      <ActionRow label="婉拒" destructive onClick={onDecline} />
    </>
  );
}
