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
  getPendingAdminKeyRevocations,
  submitAdminRoster,
} from "@/features/connect/api/admin-roster";
import type { Review } from "@/features/connect/signing/describe";
import { chainPasskeys, type Envelope } from "@/features/connect/signing/ceremony";
import { openSignable, signingInput } from "@/features/connect/signing/document";
import {
  chainRootMismatch,
  diffReview,
  draftedAdmins,
  draftedRevokedSigners,
  revokedSignerRows,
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

/** Connect's pending revoked admin keys: its own status, read in the browser (the cache key is its own). */
const pendingRevocationsKey = ["admin", "connect-pending-admin-revocations"] as const;

/**
 * 管理員 (2026-12-09). Before the first list, the administrators are the people with the `admin`
 * role; creating the list is one signed version. After it, every change is a new signed version
 * that the current administrators sign with a Passkey, and Connect stores it. Portal shows the
 * roster it has (the one Connect pushed), so the footer names the version that is in force.
 */

/** One change to the list: its title, and the administrators it leaves (user IDs). */
type Change = { title: string; admins: string[] };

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
 * The draft from Connect, checked against Portal's own view before anything is signed: each
 * administrator's chain root must be one of that person's Passkeys. The signature is a Passkey
 * one only (never this browser's session key).
 */
async function prepareChange(change: Change, data: AdminRoster): Promise<Prepared> {
  const [draft, keys] = await Promise.all([getAdminRosterDraft(change.admins), listDeviceKeys()]);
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
    note:
      data.genesis && data.status === "legacy" ? "簽署後會保存，下一版生效。" : "送出後立即生效。",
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

export function AdministratorsPage() {
  const [roster, reload] = useResource(loadAdminRoster, adminRosterKey, true, true);
  const [pendingStatus, reloadPending] = useResource(
    getPendingAdminKeyRevocations,
    pendingRevocationsKey,
    true,
    true,
  );
  const swap = useContentSwap(roster.status === "loading");
  const [change, setChange] = useState<Change | null>(null);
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
  const pendingRevocations = pendingStatus.status === "ready" ? pendingStatus.value : [];

  function done() {
    toast.success("已更新管理員名單");
    setChange(null);
    reload();
    reloadPending();
    // Portal learns the new version from Connect's push, which can land a moment after the signature.
    window.setTimeout(reload, 2000);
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
  return (
    <div className={swap.fade}>
      {pendingRevocations.length > 0 && (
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
