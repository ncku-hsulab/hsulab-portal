import { useEffect, useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@/components/deletion-review";
import { ChoiceList, SwitchRow } from "@/components/settings-page";
import { bytesText } from "@/features/operations/status/model";
import { errorMessage, UserFacingError } from "@/lib/errors";
import { deleteMachine, getDeletionPreview } from "../api/client";
import type { DeleteOptions, DeletionPreview, MachineDetail } from "../api/types";
import { ago } from "../lib/format";
import { useConnect } from "../lib/query";
import { afterRelease } from "../lib/release";
import type { Role } from "../machines/machine-screen";
import { SigningSheet } from "../signing/signing-sheet";
import {
  removalFailure,
  removalPreparer,
  runRemoval,
  type RemovalOutcome,
} from "./account-removal";

/**
 * The lines of the cascade (proposal §2.12), from Connect's preview, which also says whether the
 * machine is online now. Offline, the accounts can only be queued (T-B6). Pure, for tests.
 */
export function removalLines(
  machine: Pick<MachineDetail, "name">,
  preview: DeletionPreview,
  withAccounts: boolean,
  canSign: boolean,
  now = Date.now(),
) {
  const grants = preview.grants.filter((grant) => !grant.revokedAt);
  const homes = preview.localAccounts.reduce((sum, account) => sum + (account.homeBytes ?? 0), 0);
  const accountsLine = `hsulabd 建立的 ${preview.localAccounts.length} 個本機帳號與家目錄${homes ? `（共 ${bytesText(homes)}）` : ""}`;
  const removed = [
    `機器 ${machine.name}，hsulabd 停止並解除安裝`,
    ...(preview.routes.length
      ? [`公開路由 ${preview.routes.map((route) => route.host).join("、")}，立即停止`]
      : []),
    ...(grants.length
      ? [
          `${grants.length} 項存取${preview.openSessions ? `，${preview.openSessions} 個連線會中斷` : ""}`,
        ]
      : []),
    ...(withAccounts && preview.localAccounts.length
      ? [preview.online ? accountsLine : `${accountsLine}，在機器 24 小時內上線時刪除`]
      : []),
  ];
  const seen = preview.lastSeenAt ? `（${ago(preview.lastSeenAt, now)}上線）` : "";
  const kept = [
    ...(!withAccounts && preview.localAccounts.length
      ? [canSign ? `${accountsLine}，留在電腦上` : `${accountsLine}；刪除本機帳號需要擁有者簽署`]
      : []),
    ...(preview.online ? [] : [`機器離線${seen}：入口立即移除，機器上線後自動清除。`]),
  ];
  return { removed, kept };
}

/**
 * What happens to the machine record, given the account removal (T-B6): it is removed only once
 * the removal succeeded, or with the removal queued (`accounts: queue`) when the machine went
 * offline before reporting. A failed removal leaves the machine in place.
 */
export function deleteOptionsFor(outcome: RemovalOutcome | null, hasAccounts: boolean) {
  if (!outcome) return hasAccounts ? ({ accounts: "keep" } satisfies DeleteOptions) : {};
  if (outcome.state === "done") return { accountRemovalId: outcome.removalId };
  if (outcome.state === "queued")
    return { accountRemovalId: outcome.removalId, accounts: "queue" } satisfies DeleteOptions;
  return null;
}

/** What the toast says once the machine is gone, given what happened to its accounts. */
export function removedMessage(name: string, outcome: RemovalOutcome | null) {
  if (!outcome) return { ok: true, text: `已移除 ${name}` };
  if (outcome.state === "done") return { ok: true, text: `已移除 ${name}，並刪除本機帳號` };
  if (outcome.state === "queued")
    return { ok: true, text: `已移除 ${name} · 帳號在機器上線後刪除` };
  return { ok: false, text: `${name} 沒有移除：${removalFailure(outcome.code)}` };
}

/**
 * 移除機器 (U4). Never blocked: the cascade, then the hold with the name already filled in
 * (the CLI asks for it to be typed). When the local accounts go too, the last step is the
 * signature of an `hsulab.account-removal/1` (destroying data needs one, design §1): the removal
 * goes first, and the machine is removed after its result, or with it queued while offline.
 */
export function RemoveMachine({
  machine,
  role,
  open,
  onOpenChange,
  onRemoved,
}: {
  machine: MachineDetail;
  role: Role;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRemoved: () => void;
}) {
  const [preview] = useConnect(
    ["deletion", machine.id],
    (signal) => getDeletionPreview(machine.id, signal),
    { enabled: open },
  );
  const [withAccounts, setWithAccounts] = useState(false);
  const [signing, setSigning] = useState(false);
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (open && preview.status === "error") {
      toast.error(preview.message);
      onOpenChange(false);
    }
  }, [open, preview, onOpenChange]);
  if (preview.status !== "ready") return null;
  const { localAccounts: accounts, online } = preview.value;
  const { removed, kept } = removalLines(machine, preview.value, withAccounts, role.sign);

  async function remove(outcome: RemovalOutcome | null) {
    const options = deleteOptionsFor(outcome, accounts.length > 0);
    const message = removedMessage(machine.name, outcome);
    if (!options) throw new UserFacingError(message.text);
    // The name is filled in for the person; the server still checks it (`confirmName`).
    await deleteMachine(machine.id, machine.name, options);
    toast.success(message.text);
    onRemoved();
  }

  const close = (next: boolean) => {
    if (!next) setRound((value) => value + 1);
    onOpenChange(next);
  };
  const accountNames = accounts
    .map(
      (account) =>
        `${account.username}${account.homeBytes !== null ? ` ${bytesText(account.homeBytes)}` : ""}`,
    )
    .join("、");

  return (
    <>
      <DeletionReview
        key={round}
        open={open && !signing}
        onOpenChange={close}
        title={`移除 ${machine.name}？`}
        removed={removed}
        kept={kept}
        hold
        summary={`確認名稱：${machine.name}（已自動填入）。${machine.name} 與上面 ${removed.length} 項會一起移除${withAccounts ? "，放開後用 Passkey 簽署刪除帳號" : ""}。`}
        confirmLabel="移除"
        onDelete={async () => {
          if (withAccounts) {
            await afterRelease();
            setSigning(true);
            return false;
          }
          try {
            await remove(null);
            return true;
          } catch (failure) {
            toast.error(errorMessage(failure, "暫時無法移除這台機器。"));
            return false;
          }
        }}
      >
        {role.sign && accounts.length > 0 && online && (
          <div className="-mx-4">
            <SwitchRow
              id="remove-accounts"
              title="也刪除本機帳號與家目錄"
              hint={`${accountNames}。需要簽署；刪除完成後才移除機器。`}
              checked={withAccounts}
              disabled={false}
              onChange={setWithAccounts}
            />
          </div>
        )}
        {role.sign && accounts.length > 0 && !online && (
          <section aria-label="本機帳號" className="grid gap-2">
            <p className="text-[13px] text-pretty text-muted-foreground">
              機器離線，現在無法刪除 {accountNames}。
            </p>
            <ChoiceList
              name="remove-accounts"
              value={withAccounts ? "queue" : "keep"}
              onChange={(value) => setWithAccounts(value === "queue")}
              options={[
                {
                  value: "keep",
                  label: "只移除機器，帳號留在電腦上",
                  hint: "帳號與家目錄之後可以在電腦上自行刪除。",
                },
                {
                  value: "queue",
                  label: "等機器上線後一併刪除帳號",
                  hint: "需要簽署。機器 24 小時內上線時刪除，逾時就取消。",
                },
              ]}
            />
          </section>
        )}
      </DeletionReview>
      <SigningSheet
        open={signing}
        onOpenChange={(next) => {
          if (!next) {
            setSigning(false);
            close(false);
          }
        }}
        title={`移除 ${machine.name}`}
        machine={machine.name}
        signLabel="簽署並移除"
        showResult={false}
        prepare={() =>
          removalPreparer(
            machine,
            accounts.map((account) => account.username),
            (usernames) => ({
              sentence: [
                { text: `移除 ${machine.name}，並刪除 ` },
                { text: `${usernames.length} 個本機帳號與家目錄`, strong: true },
                { text: online ? "。" : "（機器上線時）。" },
              ],
              rows: [
                { label: "帳號", value: usernames.join("、") },
                ...removed.map((line, index) => ({ label: `${index + 1}`, value: line })),
              ],
              also: [],
              risks: ["刪除後無法復原：家目錄裡的檔案會一起刪除。"],
              from: 0,
              to: 0,
            }),
          )
        }
        submit={async (envelope) => {
          // The removal goes first; the machine follows its result (or with it queued).
          await remove(await runRemoval(machine.id, envelope));
        }}
        onDone={() => setSigning(false)}
      />
    </>
  );
}
