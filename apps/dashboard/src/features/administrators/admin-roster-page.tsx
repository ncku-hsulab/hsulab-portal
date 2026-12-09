import { useState } from "react";
import { toast } from "sonner";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, Row, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { PageState, useContentSwap } from "@ncku-hsulab/ui/loading";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { listDeviceKeys } from "@/features/connect/api/client";
import {
  ADMIN_ROSTER_TYPE,
  getAdminRosterDraft,
  getAdminRosterStatus,
  submitAdminRoster,
  submitUnsignedRevocation,
  type AdminRosterStatus,
  type PendingAdminRoster,
  type UnsignedRevocation,
} from "@/features/connect/api/admin-roster";
import type { Review } from "@/features/connect/signing/describe";
import { mirrorRevocationsToPortal } from "@/features/connect/signing/revocation-mirror";
import { chainPasskeys, type Envelope } from "@/features/connect/signing/ceremony";
import { openSignable, signingInput, type Signable } from "@/features/connect/signing/document";
import {
  revocationDocument,
  revocationTemplates,
} from "@/features/connect/signing/revocation-documents";
import {
  chainRootMismatch,
  diffReview,
  draftedAdmins,
  draftedRevokedSigners,
  nameOf,
  revokedSignerRows,
  shortKeyId,
} from "./roster-review";
import { SigningSheet } from "@/features/connect/signing/signing-sheet";
import type { Prepared } from "@/features/connect/signing/use-signing";
import { errorMessage } from "@/lib/errors";
import {
  adminRosterKey,
  loadAdminRoster,
  remindAdministrator,
  submitAdminRosterVersion,
  type AdminRoster,
  type AdminRosterPerson,
} from "./client";

/** Connect's roster status (pending version, revoked keys, unsigned revocations), read in the browser. */
const rosterStatusKey = ["admin", "connect-roster-status"] as const;

/** The options a catch-up revocation is signed with: the key only, nothing else is removed. */

/**
 * 管理員 (2026-12-09). Before the first list, the administrators are the people with the `admin`
 * role; creating the list is one signed version. After it, every change is a new signed version
 * that the current administrators sign with a Passkey, and Connect stores it. A version that needs
 * more than one signature waits for them; a revoked administrator key is caught up one prompt at a time.
 */

/** One change to the list: its title, and the administrators it leaves (user IDs). */
type Change = { title: string; admins: string[] };

/** The revocations still to sign, and the one being signed now. */
type CatchUp = { items: UnsignedRevocation[]; index: number };

const dateText = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("zh-TW", { year: "numeric", month: "long", day: "numeric" })
    : "";

const byId = (a: AdminRosterPerson, b: AdminRosterPerson) =>
  a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;

function startChange(data: AdminRoster): Change {
  return { title: "建立管理員名單", admins: data.admins.map((person) => person.userId).sort() };
}

function addChange(data: AdminRoster, person: AdminRosterPerson): Change {
  return {
    title: "新增管理員",
    admins: [...data.admins.map((admin) => admin.userId), person.userId].sort(),
  };
}

/** Re-signing the same administrators, to carry the revoked keys into the list. */
function resignChange(data: AdminRoster): Change {
  return {
    title: "更新管理員名單",
    admins: data.admins.map((admin) => admin.userId).sort(),
  };
}

function removeChange(data: AdminRoster, person: AdminRosterPerson): Change {
  return {
    title: "移除管理員",
    admins: data.admins
      .filter((admin) => admin.userId !== person.userId)
      .map((admin) => admin.userId)
      .sort(),
  };
}

/**
 * A drafted version (from Connect for a new change, or the pending one it already holds), checked
 * against Portal's own view before anything is signed: each administrator's chain root must be one
 * of that person's Passkeys. The signature is a Passkey one only (never this browser's session key).
 */
async function prepareDocument(
  draft: Signable & { chains?: unknown[] },
  data: AdminRoster,
  note: string,
): Promise<Prepared> {
  const keys = await listDeviceKeys();
  const document = await openSignable(draft, ADMIN_ROSTER_TYPE);
  const drafted = draftedAdmins(document);
  const mismatch = chainRootMismatch(data.people, drafted);
  if (mismatch)
    throw new Error(`${mismatch} 的 Passkey 與這份名單對不上，沒有任何變更。請重新整理後再試。`);
  const [input, chain] = await Promise.all([signingInput(document), chainPasskeys(keys)]);
  const { sentence, rows } = diffReview(data.people, {
    genesis: data.genesis,
    current: data.admins.map((admin) => admin.userId),
    next: drafted.map((admin) => admin.userId).sort(),
  });
  // The revoked keys the version carries (read-only): cumulative, from the drafted document itself.
  const revoked = revokedSignerRows(data.people, draftedRevokedSigners(document));
  const review: Review = {
    sentence: [{ text: sentence }],
    note,
    rows: [...rows, ...revoked],
    also: [],
    risks: [],
    from: 0,
    to: 0,
  };
  return {
    input,
    chain,
    review,
    chains: draft.chains,
    documentKind: "admin-roster",
    passkeyOnly: true,
  };
}

async function prepareChange(change: Change, data: AdminRoster): Promise<Prepared> {
  const draft = await getAdminRosterDraft(change.admins);
  return prepareDocument(
    draft,
    data,
    data.genesis && data.status === "legacy" ? "簽署後會保存，下一版生效。" : "送出後立即生效。",
  );
}

/** The pending version: already drafted and partly signed, this administrator adds a signature. */
function preparePending(pending: PendingAdminRoster, data: AdminRoster): Promise<Prepared> {
  return prepareDocument(pending.document, data, "取得全部所需簽署後，名單才會生效。");
}

/**
 * One revocation waiting for this administrator's signature: Connect's template, re-timed to now, with
 * the chain proofs it provided. A Passkey signs it alone, so it gets its own prompt.
 */
async function prepareCatchUp(item: UnsignedRevocation): Promise<Prepared> {
  const [template] = revocationTemplates([{ keyId: item.keyId, document: item.document }]);
  if (!template) throw new Error("這筆撤銷的內容不完整，請重新整理後再試。");
  const [input, chain] = await Promise.all([
    signingInput(revocationDocument(template, new Date())),
    listDeviceKeys().then((keys) => chainPasskeys(keys)),
  ]);
  return {
    input,
    chain,
    chains: item.chains.length ? item.chains : undefined,
    passkeyOnly: true,
    review: {
      sentence: [{ text: "撤銷這把管理員金鑰" }],
      note: "",
      rows: [],
      also: [],
      risks: [],
      from: 0,
      to: 0,
    },
  };
}

export function AdministratorsPage({ currentUserId }: { currentUserId: string }) {
  const [roster, reload] = useResource(loadAdminRoster, adminRosterKey, true, true);
  const [statusState, reloadStatus] = useResource(
    getAdminRosterStatus,
    rosterStatusKey,
    true,
    true,
  );
  const swap = useContentSwap(roster.status === "loading");
  const [change, setChange] = useState<Change | null>(null);
  const [signingPending, setSigningPending] = useState(false);
  const [catchUp, setCatchUp] = useState<CatchUp | null>(null);
  const [picking, setPicking] = useState(false);
  // The signed version Connect accepted but Portal has not stored yet: retried quietly.
  const [portalPending, setPortalPending] = useState<Envelope | null>(null);
  if (roster.status !== "ready" || swap.hold)
    return (
      <PageState
        status={swap.hold ? "loading" : roster.status}
        message={roster.status === "error" ? roster.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="navigation" caption groups={2} rows={3} />}
      />
    );
  const data = roster.value;
  const status: AdminRosterStatus =
    statusState.status === "ready"
      ? statusState.value
      : { pending: null, pendingRevokedKeys: [], unsignedRevocations: [] };

  function done() {
    toast.success("已更新管理員名單");
    setChange(null);
    setSigningPending(false);
    reload();
    reloadStatus();
    // Portal learns the new version from Connect's push, which can land a moment after the signature.
    window.setTimeout(reload, 2000);
  }

  /** One revocation signed; the next one comes up, or the catch-up ends with the last. */
  function catchUpDone() {
    if (!catchUp) return;
    if (catchUp.index + 1 < catchUp.items.length)
      setCatchUp({ ...catchUp, index: catchUp.index + 1 });
    else {
      setCatchUp(null);
      toast.success("已補簽全部撤銷");
    }
    reloadStatus();
  }

  /** Portal gets the same envelope once Connect has accepted it. A failure waits for a quiet retry. */
  function mirrorToPortal(envelope: Envelope) {
    submitAdminRosterVersion(envelope).then(
      () => setPortalPending(null),
      () => setPortalPending(envelope),
    );
  }

  const portalSync = portalPending && (
    <Section footer="名單已由 HsuLab Connect 收到，這裡稍後會同步。">
      <ActionRow label="重新同步" onClick={() => mirrorToPortal(portalPending)} />
    </Section>
  );

  const sheet = change && (
    <SigningSheet
      open
      onOpenChange={(open) => {
        if (!open) setChange(null);
      }}
      title={change.title}
      machine="管理員名單"
      signLabel="簽署並送出"
      doneTitle="已更新管理員名單"
      link="管理員"
      prepare={() => () => prepareChange(change, data)}
      submit={async (envelope) => {
        await submitAdminRoster(envelope);
        mirrorToPortal(envelope);
      }}
      onDone={done}
    />
  );

  const pendingSheet = signingPending && status.pending && (
    <SigningSheet
      open
      onOpenChange={(open) => {
        if (!open) setSigningPending(false);
      }}
      title="確認管理員名單"
      machine="管理員名單"
      signLabel="簽署並送出"
      doneTitle="已簽署管理員名單"
      link="管理員"
      prepare={() => () => preparePending(status.pending!, data)}
      submit={async (envelope) => {
        await submitAdminRoster(envelope);
        mirrorToPortal(envelope);
      }}
      onDone={done}
    />
  );

  const current = catchUp?.items[catchUp.index];
  const catchUpSheet = catchUp && current && (
    <SigningSheet
      key={catchUp.index}
      open
      onOpenChange={(open) => {
        if (!open) setCatchUp(null);
      }}
      title="補簽撤銷"
      description={`第 ${catchUp.index + 1} 筆，共 ${catchUp.items.length} 筆`}
      machine="管理員金鑰"
      signLabel="簽署撤銷"
      doneTitle="已補簽這筆撤銷"
      link="管理員"
      prepare={() => () => prepareCatchUp(current)}
      submit={async (envelope) => {
        await submitUnsignedRevocation(current.keyId, envelope);
        // Connect accepted this administrator's signature: Portal gets the same document, quietly.
        mirrorRevocationsToPortal([envelope]);
      }}
      onDone={catchUpDone}
    />
  );

  if (!data.genesis)
    return (
      <div className={swap.fade}>
        <StartRoster data={data} onStart={setChange} />
        {portalSync}
        {sheet}
      </div>
    );
  // While a stored list is not in force yet (legacy: the release sets the genesis later) or cannot
  // be verified (failed: nobody is an administrator), say so under the list.
  const statusNote =
    data.status === "legacy"
      ? "名單已簽署並儲存，將於下一版生效；目前仍依管理員角色判定。"
      : data.status === "failed"
        ? "名單目前無法驗證，因此沒有任何管理員。請聯絡維運人員。"
        : "";

  const candidates = data.people.filter((person) => !person.admin).sort(byId);
  const pending = status.pending;
  const alreadySigned = pending !== null && pending.signers.includes(currentUserId);
  return (
    <div className={swap.fade}>
      {status.pendingRevokedKeys.length > 0 && (
        <Notice
          tone="warning"
          className="mb-5"
          action={
            <button
              type="button"
              onClick={() => setChange(resignChange(data))}
              className="shrink-0 font-medium underline underline-offset-4"
            >
              簽署新版
            </button>
          }
        >
          有管理員金鑰已撤銷，請簽署新版名單。
        </Notice>
      )}
      {pending && (
        <Section
          caption="待簽署的變更"
          footer={`已有 ${pending.signers.length} 位管理員簽署，共需 ${pending.required} 位。`}
        >
          {alreadySigned ? (
            <ActionRow label="等待另一位管理員確認" disabled onClick={() => undefined} />
          ) : (
            <ActionRow label="確認並簽署" onClick={() => setSigningPending(true)} />
          )}
        </Section>
      )}
      <Section
        caption="管理員"
        footer={`版本 ${data.version} · ${dateText(data.issuedAt)} · ${
          data.signedBy ? `${data.signedBy.name} 最後簽署` : "尚無簽署紀錄"
        }`}
      >
        {data.admins.map((person) => (
          <ValueRow
            key={person.userId}
            label={person.name}
            detail={person.email}
            value={person.passkeyReady ? "可簽署" : "未開啟 Passkey"}
            tone={person.passkeyReady ? "good" : "warn"}
            trailing={
              <RowButton
                destructive
                label={`移除 ${person.name}`}
                disabled={data.admins.length <= 1}
                onClick={() => setChange(removeChange(data, person))}
              >
                移除
              </RowButton>
            }
          />
        ))}
      </Section>
      {status.unsignedRevocations.length > 0 && (
        <Section
          caption="撤銷待補簽"
          footer={`${status.unsignedRevocations
            .map((item) => `${nameOf(data.people, item.userId)} · 金鑰 ${shortKeyId(item.keyId)}`)
            .join("、")}。每筆各需要一次 Passkey 簽署。`}
        >
          <ActionRow
            label="補簽撤銷"
            disabled={catchUp !== null}
            onClick={() => setCatchUp({ items: status.unsignedRevocations, index: 0 })}
          />
        </Section>
      )}
      <Section
        footer={`${statusNote}${statusNote ? " " : ""}新增或移除都要由一位管理員用 Passkey 簽署。`}
      >
        <ActionRow label="新增管理員" onClick={() => setPicking(true)} />
      </Section>
      {portalSync}
      <EditSheet
        open={picking}
        onOpenChange={setPicking}
        title="新增管理員"
        description="只能加入已開啟 Passkey 簽署的成員。"
      >
        <Section caption="成員">
          {candidates.length === 0 && <Row label="沒有可以加入的成員" />}
          {candidates.map((person) => (
            <Row
              key={person.userId}
              label={person.name}
              detail={person.email}
              value={person.passkeyReady ? undefined : "未開啟 Passkey"}
              disabled={!person.passkeyReady}
              onClick={() => {
                setPicking(false);
                setChange(addChange(data, person));
              }}
            />
          ))}
        </Section>
      </EditSheet>
      {sheet}
      {pendingSheet}
      {catchUpSheet}
    </div>
  );
}

/** Before the list exists: the current administrators, and whether each can sign the first version. */
function StartRoster({ data, onStart }: { data: AdminRoster; onStart: (change: Change) => void }) {
  const admins = [...data.admins].sort(byId);
  const notReady = admins.filter((person) => !person.passkeyReady);
  const canStart = admins.length > 0 && notReady.length === 0;
  async function remind(person: AdminRosterPerson) {
    try {
      await remindAdministrator(person.userId);
      toast.success(`已提醒 ${person.name} 設定 Passkey`);
    } catch (failure) {
      toast.error(errorMessage(failure, "沒有送出提醒，請稍後再試。"));
    }
  }
  return (
    <>
      <Section
        caption="目前的管理員"
        footer={
          notReady.length
            ? `${notReady.map((person) => person.name).join("、")} 還沒開啟 Passkey 簽署，開啟後才能建立名單。`
            : "建立後，變更管理員都要用 Passkey 簽署。"
        }
      >
        {admins.map((person) => (
          <ValueRow
            key={person.userId}
            label={person.name}
            detail={person.email}
            value={person.passkeyReady ? "已開啟簽署" : "未開啟 Passkey"}
            tone={person.passkeyReady ? "good" : "warn"}
            trailing={
              person.passkeyReady ? undefined : (
                <RowButton
                  label={`提醒 ${person.name} 設定 Passkey`}
                  onClick={() => void remind(person)}
                >
                  提醒
                </RowButton>
              )
            }
          />
        ))}
      </Section>
      <Section>
        <ActionRow
          label="建立管理員名單"
          disabled={!canStart}
          onClick={() => onStart(startChange(data))}
        />
      </Section>
    </>
  );
}
