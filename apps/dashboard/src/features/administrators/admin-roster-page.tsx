import { useState } from "react";
import { toast } from "sonner";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, Row, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { PageState, useContentSwap } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { listDeviceKeys } from "@/features/connect/api/client";
import {
  ADMIN_ROSTER_TYPE,
  getAdminRosterDraft,
  submitAdminRoster,
} from "@/features/connect/api/admin-roster";
import type { Review } from "@/features/connect/signing/describe";
import { chainPasskeys } from "@/features/connect/signing/ceremony";
import { openSignable, signingInput } from "@/features/connect/signing/document";
import { SigningSheet } from "@/features/connect/signing/signing-sheet";
import type { Prepared } from "@/features/connect/signing/use-signing";
import {
  adminRosterKey,
  loadAdminRoster,
  type AdminRoster,
  type AdminRosterPerson,
} from "./client";

/**
 * 管理員 (2026-12-09). Before the first list, the administrators are the people with the `admin`
 * role; creating the list is one signed version. After it, every change is a new signed version
 * that the current administrators sign with a Passkey, and Connect stores it. Portal shows the
 * roster it has (the one Connect pushed), so the footer names the version that is in force.
 */

/** One change to the list: the next administrators, and the sentence that says it. */
type Change = { title: string; admins: string[]; sentence: string };

const dateText = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString("zh-TW", { year: "numeric", month: "long", day: "numeric" })
    : "";

const byId = (a: AdminRosterPerson, b: AdminRosterPerson) =>
  a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0;

function startChange(data: AdminRoster): Change {
  const admins = data.admins.map((person) => person.userId).sort();
  return {
    title: "建立管理員名單",
    admins,
    sentence: `建立管理員名單，共 ${admins.length} 位管理員`,
  };
}

function addChange(data: AdminRoster, person: AdminRosterPerson): Change {
  return {
    title: "新增管理員",
    admins: [...data.admins.map((admin) => admin.userId), person.userId].sort(),
    sentence: `新增 ${person.name} 為管理員`,
  };
}

function removeChange(data: AdminRoster, person: AdminRosterPerson): Change {
  return {
    title: "移除管理員",
    admins: data.admins
      .filter((admin) => admin.userId !== person.userId)
      .map((admin) => admin.userId)
      .sort(),
    sentence: `移除 ${person.name} 的管理員身分`,
  };
}

/** The draft from Connect, read and checked by the signing sheet, then the Passkey signature. */
async function prepareChange(change: Change): Promise<Prepared> {
  const [draft, keys] = await Promise.all([getAdminRosterDraft(change.admins), listDeviceKeys()]);
  const document = await openSignable(draft, ADMIN_ROSTER_TYPE);
  const [input, chain] = await Promise.all([signingInput(document), chainPasskeys(keys)]);
  const review: Review = {
    sentence: [{ text: change.sentence }],
    note: "管理員名單變更後，新的名單立即生效。",
    rows: [],
    also: [],
    risks: [],
    from: 0,
    to: 0,
  };
  return { input, chain, review, chains: draft.chains, documentKind: "admin-roster" };
}

export function AdministratorsPage() {
  const [roster, reload] = useResource(loadAdminRoster, adminRosterKey, true, true);
  const swap = useContentSwap(roster.status === "loading");
  const [change, setChange] = useState<Change | null>(null);
  const [picking, setPicking] = useState(false);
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

  function done() {
    toast.success("已更新管理員名單");
    setChange(null);
    reload();
    // Portal learns the new version from Connect's push, which can land a moment after the signature.
    window.setTimeout(reload, 2000);
  }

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
      prepare={() => () => prepareChange(change)}
      submit={async (envelope) => {
        await submitAdminRoster(envelope);
      }}
      onDone={done}
    />
  );

  if (!data.genesis)
    return (
      <div className={swap.fade}>
        <StartRoster data={data} onStart={setChange} />
        {sheet}
      </div>
    );

  const candidates = data.people.filter((person) => !person.admin).sort(byId);
  return (
    <div className={swap.fade}>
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
      <Section footer="新增與移除都要由目前的管理員用 Passkey 簽署。管理員不能用成員頁面或角色勾選變更。">
        <ActionRow label="新增管理員" onClick={() => setPicking(true)} />
      </Section>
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
  return (
    <>
      <Section
        caption="目前的管理員"
        footer={
          notReady.length
            ? `還有 ${notReady.map((person) => person.name).join("、")} 沒開啟 Passkey 簽署。請他們先到 Passkey 開啟，再建立名單。`
            : "建立後，之後的變更都要由名單上的管理員用 Passkey 簽署。"
        }
      >
        {admins.map((person) => (
          <ValueRow
            key={person.userId}
            label={person.name}
            detail={person.email}
            value={person.passkeyReady ? "已開啟簽署" : "未開啟 Passkey"}
            tone={person.passkeyReady ? "good" : "warn"}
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
