import { useReducedMotion } from "motion/react";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { HoldButton } from "@ncku-hsulab/ui/hold-button";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { Section, ToggleRow } from "@ncku-hsulab/ui/list";
import { bytesText } from "@/features/operations/status/model";
import { errorMessage, UserFacingError } from "@/lib/errors";
import { deleteMachine, getDeletionPreview } from "../api/client";
import type { DeleteOptions, DeletionPreview, MachineDetail } from "../api/types";
import { ago, grantWordsFor, left } from "../lib/format";
import { useConnect } from "../lib/query";
import { afterRelease } from "../lib/release";
import type { Access } from "../machines/machine-screen";
import { SignStage } from "../signing/sign-stage";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  removalFailure,
  removalPreparer,
  runRemoval,
  type RemovalOutcome,
} from "./account-removal";
import { CeremonyOverlay, Ceremony, type StagePhase } from "@ncku-hsulab/ui/full-screen";
import { FlowHero } from "@/features/connect/lib/ceremony-hero";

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
      ? [`自架服務 ${preview.routes.map((route) => route.host).join("、")}，立即停止`]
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
 * 移除機器 (U4) as one full-screen ceremony (2026-11-30). Never blocked: (a) what goes, with the
 * whole cascade from Connect's preview (public routes, shares, open connections, the local
 * accounts hsulabd created), (b) press and hold with the name already filled in (the CLI asks
 * for it to be typed), (c) when the local accounts go too, the signature of an
 * `hsulab.account-removal/1` (destroying data needs one, design §1), (d) done. The removal goes
 * first; the machine is removed after its result, or with it queued while offline.
 */
export function RemoveMachine({
  machine,
  access,
  open,
  onOpenChange,
  onRemoved,
}: {
  machine: MachineDetail;
  access: Access;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onRemoved: () => void;
}) {
  const [preview, retry] = useConnect(
    ["deletion", machine.id],
    (signal) => getDeletionPreview(machine.id, signal),
    { enabled: open },
  );
  const reduced = Boolean(useReducedMotion());
  const [withAccounts, setWithAccounts] = useState(false);
  const [stage, setStage] = useState<"review" | "hold" | "sign">("review");
  const [phase, setPhase] = useState<"idle" | "working" | "done">("idle");
  const [early, setEarly] = useState(false);
  const [signBusy, setSignBusy] = useState(false);
  const [result, setResult] = useState<{ text: string; ok: boolean } | null>(null);
  const exitRef = useRef<() => void>(() => undefined);
  // Closing resets, so every opening starts from the cascade.
  const close = () => {
    onOpenChange(false);
    setStage("review");
    setPhase("idle");
    setEarly(false);
    setResult(null);
  };
  const finish = () => {
    close();
    if (result?.ok) onRemoved();
  };
  const ready = preview.status === "ready" ? preview.value : null;
  const accounts = ready?.localAccounts ?? [];
  const online = ready?.online ?? false;
  const lines = ready ? removalLines(machine, ready, withAccounts, access.can("sign")) : null;
  const busy = phase === "working" || signBusy;
  const exit = result
    ? finish
    : stage === "review"
      ? close
      : stage === "hold"
        ? () => setStage("review")
        : () => exitRef.current();

  /** Deletes the machine record after the account removal's result; the message for 完成. */
  async function remove(outcome: RemovalOutcome | null) {
    const options = deleteOptionsFor(outcome, accounts.length > 0);
    const message = removedMessage(machine.name, outcome);
    if (!options) throw new UserFacingError(message.text);
    // The name is filled in for the person; the server still checks it (`confirmName`).
    await deleteMachine(machine.id, machine.name, options);
    setResult(message);
  }

  const hero = (phase: StagePhase = "idle") => (
    <FlowHero
      from={{ kind: "person", label: "你" }}
      to={{ kind: "machine", label: machine.name }}
      link="移除"
      phase={phase}
      severed
    />
  );
  const accountNames = accounts
    .map(
      (account) =>
        `${account.username}${account.homeBytes !== null ? ` ${bytesText(account.homeBytes)}` : ""}`,
    )
    .join("、");

  let body: ReactNode;
  if (result)
    body = (
      <Ceremony
        phase="done"
        stepKey="done"
        eyebrow="移除機器"
        title={result.text}
        done={{
          tone: result.ok ? "good" : "stop",
          title: result.text,
          line: result.ok
            ? "自架服務、分享與連線已一起停止。"
            : "機器還在，沒有其他變更。可以稍後再試。",
          onDone: finish,
        }}
      />
    );
  else if (!ready || !lines)
    body = (
      <Ceremony
        phase="idle"
        eyebrow="移除機器"
        hero={hero()}
        // Reading what goes: a small spinner in the title's place, only past 300 ms.
        title={
          preview.status === "error" ? (
            "暫時無法讀取要移除的內容"
          ) : (
            <PendingIndicator pending label="正在讀取要移除的內容" />
          )
        }
        lead={preview.status === "error" ? preview.message : undefined}
        action={preview.status === "error" ? { label: "再試一次", onClick: retry } : undefined}
        exit={close}
        closeLabel="取消"
      />
    );
  else if (stage === "sign")
    body = (
      <SignStage
        eyebrow="移除機器"
        machine={machine.name}
        hero={hero}
        signLabel="移除"
        showResult={false}
        backLabel="返回"
        onBack={() => setStage("hold")}
        onBusy={setSignBusy}
        exitRef={exitRef}
        prepare={removalPreparer(
          machine,
          accounts.map((account) => account.username),
          (usernames) => ({
            sentence: [
              { text: `移除 ${machine.name}，並刪除 ` },
              { text: `${usernames.length} 個本機帳號與家目錄`, strong: true },
              { text: online ? "。" : "（機器上線時）。" },
            ],
            rows: [{ label: "帳號", value: usernames.join("、") }],
            also: [],
            risks: ["刪除後無法復原：家目錄裡的檔案會一起刪除。"],
            from: 0,
            to: 0,
          }),
        )}
        submit={async (envelope) => {
          // The removal goes first; the machine follows its result (or with it queued).
          await remove(await runRemoval(machine.id, envelope));
        }}
        onFinish={() => undefined}
      />
    );
  else
    body = (
      <Ceremony
        phase="idle"
        stepKey={stage}
        eyebrow="移除機器"
        hero={hero()}
        title={stage === "review" ? `移除 ${machine.name}` : `按住按鈕移除 ${machine.name}`}
        lead={
          stage === "review"
            ? "移除後無法復原。下面的項目會一起停止或刪除。"
            : `按住約 1 秒移除，放開就取消${withAccounts ? "。接著用 Passkey 簽署刪除帳號" : ""}。`
        }
        action={
          stage === "review"
            ? { label: "繼續移除", tone: "destructive", onClick: () => setStage("hold") }
            : undefined
        }
        actionNode={
          stage === "hold" ? (
            <div className="w-full sm:w-72 [&>button]:h-14 [&>button]:w-full [&>button]:rounded-full [&>button]:text-[16px]">
              <HoldButton
                label="按住移除"
                status={phase}
                reduced={reduced}
                onEarlyRelease={() => setEarly(true)}
                onConfirm={() => {
                  if (withAccounts) {
                    void afterRelease().then(() => setStage("sign"));
                    return;
                  }
                  setPhase("working");
                  void remove(null)
                    .catch((failure) => {
                      toast.error(errorMessage(failure, "暫時無法移除這台機器。"));
                    })
                    .finally(() => setPhase("idle"));
                }}
              />
            </div>
          ) : undefined
        }
        notice={
          stage === "hold" && early ? (
            <p className="text-center text-[14px] text-destructive">
              放開了，沒有移除。要按住到填滿。
            </p>
          ) : undefined
        }
        exit={busy ? undefined : exit}
        closeLabel={stage === "hold" ? "返回" : "取消"}
      >
        {stage === "review" && (
          <Cascade
            machine={machine}
            preview={ready}
            lines={lines}
            accountNames={accountNames}
            canSign={access.can("sign")}
            withAccounts={withAccounts}
            onAccounts={setWithAccounts}
          />
        )}
      </Ceremony>
    );

  return (
    <CeremonyOverlay open={open} busy={busy} onCancel={exit}>
      {body}
    </CeremonyOverlay>
  );
}

/** (a) The whole cascade, item by item, with the account choice. */
function Cascade({
  machine,
  preview,
  lines,
  accountNames,
  canSign,
  withAccounts,
  onAccounts,
}: {
  machine: MachineDetail;
  preview: DeletionPreview;
  lines: { removed: string[]; kept: string[] };
  accountNames: string;
  canSign: boolean;
  withAccounts: boolean;
  onAccounts: (value: boolean) => void;
}) {
  const grants = preview.grants.filter((grant) => !grant.revokedAt);
  const accounts = preview.localAccounts;
  return (
    <div className="grid gap-7 text-left">
      {/* Routes and shares are listed one by one below, so their summary lines are left out. */}
      <CascadeList
        heading="一起移除"
        tone="remove"
        lines={lines.removed.filter(
          (line) => !line.startsWith("自架服務") && !/^\d+ 項存取/.test(line),
        )}
      />
      {preview.routes.length > 0 && (
        <CascadeList
          heading="停止的自架服務"
          tone="detail"
          lines={preview.routes.map((route) => `${route.host}（${route.service}）`)}
        />
      )}
      {grants.length > 0 && (
        <CascadeList
          heading={`結束的分享${preview.openSessions ? `（${preview.openSessions} 個連線會中斷）` : ""}`}
          tone="detail"
          lines={grants.map(
            (grant) =>
              `${grant.granteeName ?? (grant.grantee.type === "role" ? "角色" : "成員")} · ${grantWordsFor(grant.permissions)}${grant.deviceLabel ? ` · ${grant.deviceLabel}` : ""}${grant.expiresAt ? ` · ${left(grant.expiresAt)}` : " · 長期"}`,
          )}
        />
      )}
      {canSign && accounts.length > 0 && preview.online && (
        <Section label="本機帳號">
          <ToggleRow
            label="也刪除本機帳號與家目錄"
            detail={accountNames}
            info="需要簽署；刪除完成後才移除機器。"
            checked={withAccounts}
            onChange={onAccounts}
          />
        </Section>
      )}
      {canSign && accounts.length > 0 && !preview.online && (
        <Section caption="本機帳號" footer={`${machine.name} 離線，現在無法刪除 ${accountNames}。`}>
          <ChoiceRows
            name="remove-accounts"
            value={withAccounts ? "queue" : "keep"}
            onChange={(value) => onAccounts(value === "queue")}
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
        </Section>
      )}
      <CascadeList heading="保留" tone="keep" lines={lines.kept} />
    </div>
  );
}

function CascadeList({
  heading,
  lines,
  tone,
}: {
  heading: string;
  lines: string[];
  tone: "remove" | "detail" | "keep";
}) {
  if (!lines.length) return null;
  return (
    <section aria-label={heading} className="grid gap-2">
      <h2 className="text-[13px] font-medium text-muted-foreground">{heading}</h2>
      <ul
        className={cn(
          "grid gap-1.5 leading-relaxed",
          tone === "detail" ? "text-[14px]" : "text-[15.5px]",
          tone === "keep" && "text-muted-foreground",
        )}
      >
        {lines.map((line) => (
          <li key={line} className="flex gap-3">
            <span
              aria-hidden
              className={cn(
                "mt-[0.65em] size-1.5 shrink-0 rounded-full",
                tone === "remove"
                  ? "bg-destructive"
                  : tone === "detail"
                    ? "bg-destructive/40"
                    : "bg-muted-foreground/40",
              )}
            />
            <span className="min-w-0 break-words">{line}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}
