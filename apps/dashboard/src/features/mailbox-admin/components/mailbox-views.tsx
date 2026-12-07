import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { Activity, AtSign, LayoutList, Mail, Settings2 } from "lucide-react";
import { NavAddButton } from "@ncku-hsulab/ui/nav-actions";
import { Inbox, MailX, Plus, ShieldAlert, UserRound, UsersRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import type { Crumb } from "@ncku-hsulab/ui/breadcrumbs";
import { ListToolbar } from "@ncku-hsulab/ui/list-toolbar";
import { EmptyState, Notice, PageHeader } from "@ncku-hsulab/ui/page-layout";
import { Chip } from "@ncku-hsulab/ui/resource-list";
import { SectionLayout, withIcons } from "@ncku-hsulab/ui/section-layout";
import {
  CopyRow,
  FieldRow,
  NavigationRow,
  Section,
  ToggleRow,
  ValueRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { SaveBar } from "@ncku-hsulab/ui/settings-page";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import { Button } from "@ncku-hsulab/ui/button";
import { Input } from "@ncku-hsulab/ui/input";
import { AuditActivity } from "@/features/operations/audit/activity";
import { useListQuery } from "@/hooks/use-list-query";
import { errorMessage } from "@/lib/errors";
import {
  mailboxErrors,
  updateMailbox,
  type AdminMailbox,
  type MailboxAdminOverview,
  type MailboxKind,
} from "../client";
import {
  filterMailboxes,
  isMailboxQueryNarrowed,
  mailboxQueryDefaults,
  normalizeMailboxQuery,
  type MailboxQuery,
} from "../lib/query";
import { mailboxTabLabel, mailboxTabs, viewPath, type MailboxTab, type View } from "../lib/views";
import { grantSummary, GrantsEditor } from "./grants";

export const kindMeta: Record<MailboxKind, { label: string; icon: typeof Inbox }> = {
  shared: { label: "共用", icon: UsersRound },
  personal: { label: "個人", icon: UserRound },
  quarantine: { label: "隔離匣", icon: ShieldAlert },
};

export function mailboxError(failure: unknown, fallback: string): string {
  if (failure instanceof ApiError && failure.code && mailboxErrors[failure.code])
    return mailboxErrors[failure.code]!;
  return errorMessage(failure, fallback);
}

const personName = (data: MailboxAdminOverview, id: string | null) =>
  data.people.find((person) => person.id === id)?.displayName ?? "未知帳號";

/** Who can use a mailbox, in a few words. */
function whoText(box: AdminMailbox, data: MailboxAdminOverview) {
  return box.kind === "personal" ? personName(data, box.ownerId) : grantSummary(box, data);
}

export type MailboxNav = {
  go: (view: View) => void;
  replace: (view: View) => void;
  back: (parent: View) => void;
  crumbs: (levels: Crumb[]) => Crumb[];
};

/** 信箱管理's list: find a mailbox by name, address or owner, its kind and state. */
export function MailboxList({
  data,
  nav,
  refreshing,
}: {
  data: MailboxAdminOverview;
  nav: MailboxNav;
  refreshing: boolean;
}) {
  const [raw, setQuery] = useListQuery(mailboxQueryDefaults);
  const query = normalizeMailboxQuery(raw);
  const shown = filterMailboxes(data, query);
  const hasQuarantine = data.mailboxes.some((box) => box.kind === "quarantine" && box.enabled);
  const count = (kind: MailboxKind) => data.mailboxes.filter((box) => box.kind === kind).length;
  return (
    <>
      <PageHeader
        phoneTitle="bar"
        breadcrumbs={nav.crumbs([])}
        title="信箱管理"
        info={`@${data.domain} 的收件地址與誰能讀。寄到沒有設定地址的信，一律收進隔離匣。`}
        refreshing={refreshing}
        actions={<NavAddButton label="新增信箱" onClick={() => nav.go({ name: "new" })} />}
      />
      {!hasQuarantine && (
        <Notice tone="warning" className="mb-5">
          尚未設定隔離匣，寄到未知地址的信無處可放。
        </Notice>
      )}
      <ListToolbar
        search={{
          value: query.q,
          onChange: (q) => setQuery({ q }),
          placeholder: "搜尋名稱、地址或擁有者",
        }}
        filters={[
          {
            label: "類型",
            value: query.kind,
            onChange: (kind) => setQuery({ kind: kind as MailboxQuery["kind"] }),
            options: [
              { value: "all", label: "全部" },
              { value: "shared", label: `共用 ${count("shared")}` },
              { value: "personal", label: `個人 ${count("personal")}` },
              { value: "quarantine", label: "隔離匣" },
            ],
          },
          {
            label: "狀態",
            value: query.state,
            onChange: (state) => setQuery({ state: state as MailboxQuery["state"] }),
            options: [
              { value: "all", label: "所有狀態" },
              { value: "on", label: "啟用中" },
              { value: "off", label: "已停用" },
            ],
          },
        ]}
        sort={{
          value: query.sort,
          onChange: (sort) => setQuery({ sort: sort as MailboxQuery["sort"] }),
          options: [
            { value: "name", label: "名稱" },
            { value: "address", label: "地址" },
            { value: "messages", label: "信件最多" },
          ],
        }}
      />
      {shown.length === 0 ? (
        <EmptyState
          icon={<Inbox />}
          title={isMailboxQueryNarrowed(query) ? "沒有符合的信箱" : "還沒有信箱"}
          info={
            isMailboxQueryNarrowed(query)
              ? "換個關鍵字、類型或狀態看看。"
              : "新增共用信箱後，成員就能在收件匣讀到寄給它的信。"
          }
          action={
            isMailboxQueryNarrowed(query) ? (
              <Button
                variant="ghost"
                className="rounded-full"
                onClick={() => setQuery({ q: "", kind: "all", state: "all" })}
              >
                清除篩選
              </Button>
            ) : (
              <Button className="rounded-full" onClick={() => nav.go({ name: "new" })}>
                <Plus aria-hidden />
                新增信箱
              </Button>
            )
          }
        />
      ) : (
        <Section label="信箱">
          {shown.map((box, index) => {
            const view: View = { name: "mailbox", id: box.id, tab: "overview" };
            return (
              <NavigationRow
                key={box.id}
                appear
                index={index}
                href={viewPath(view)}
                onNavigate={() => nav.go(view)}
                icon={box.enabled ? kindMeta[box.kind].icon : MailX}
                muted={!box.enabled}
                title={box.label}
                badges={
                  <>
                    <Chip label={kindMeta[box.kind].label} tone="info" />
                    {!box.enabled && <Chip label="已停用" />}
                  </>
                }
                subtitle={
                  <>
                    <span className="font-mono text-[12.5px] text-foreground/80">
                      {box.address ?? "未知收件人"}
                    </span>
                    {" · "}
                    {whoText(box, data)}
                    {" · "}
                    {box.messages} 封信
                  </>
                }
              />
            );
          })}
        </Section>
      )}
    </>
  );
}

/**
 * /admin/mailboxes/m/<id>/…: the mailbox's header and tabs stay mounted while the tab's
 * content changes below them.
 */
export function MailboxScreen({
  data,
  box,
  tab: asked,
  nav,
  reload,
  refreshing,
}: {
  data: MailboxAdminOverview;
  box: AdminMailbox;
  tab: MailboxTab;
  nav: MailboxNav;
  reload: () => void;
  refreshing: boolean;
}) {
  // Personal mailboxes have no grants to edit.
  const tabs = mailboxTabs.filter((value) => value !== "access" || box.kind !== "personal");
  const tab = tabs.includes(asked) ? asked : "overview";
  const at = (value: MailboxTab): View => ({ name: "mailbox", id: box.id, tab: value });
  const crumbs = nav.crumbs([
    {
      label: box.label,
      href: viewPath(at("overview")),
      onNavigate: () => nav.back(at("overview")),
    },
    ...(tab !== "overview" ? [{ label: mailboxTabLabel[tab], href: "" }] : []),
  ]);
  let content;
  if (tab === "access")
    content = (
      <AccessForm key={`${box.id}:${box.revision}`} data={data} box={box} reload={reload} />
    );
  else if (tab === "settings")
    content = <SettingsTab key={`${box.id}:${box.revision}`} box={box} reload={reload} />;
  else if (tab === "activity")
    content = (
      <AuditActivity
        filters={{ targetType: "mailbox", targetId: box.id }}
        link={{ type: "mailbox", target: box.id }}
        hideTarget
        empty="這個信箱還沒有變更紀錄。"
      />
    );
  else content = <MailboxOverview data={data} box={box} />;
  return (
    <>
      <SectionLayout
        label={`${box.label} 的頁面`}
        value={tab}
        onSelect={(value) => nav.replace(at(value))}
        pages={withIcons(
          tabs.map((value) => ({
            value,
            label: mailboxTabLabel[value],
            href: viewPath(at(value)),
            summary:
              value === "access"
                ? whoText(box, data)
                : value === "settings" && !box.enabled
                  ? "已停用"
                  : undefined,
          })),
          { overview: LayoutList, access: UsersRound, settings: Settings2, activity: Activity },
          LayoutList,
        )}
        title={box.label}
        crumbs={tab === "overview" ? crumbs : crumbs.slice(0, -1)}
        root="overview"
        phoneRoot="list+content"
        header={
          <PageHeader
            phoneTitle="bar"
            breadcrumbs={crumbs}
            title={box.label}
            // Enabled is the normal state: no pill; only 已停用 says so.
            status={box.enabled ? undefined : <StatusText label="已停用" tone="quiet" />}
            subtitle={`${kindMeta[box.kind].label}信箱 · ${box.address ?? "收下寄到未知地址的信"}`}
            copyId={{ value: box.id, label: "信箱 ID" }}
            refreshing={refreshing}
            className="lg:mb-6"
          />
        }
      >
        {content}
      </SectionLayout>
    </>
  );
}

function MailboxOverview({ data, box }: { data: MailboxAdminOverview; box: AdminMailbox }) {
  const Kind = kindMeta[box.kind].icon;
  return (
    <Section caption="信箱" footer={box.kind === "personal" ? "只有擁有者能讀。" : undefined}>
      {box.address ? (
        <CopyRow icon={AtSign} label="地址" value={box.address} mono />
      ) : (
        <ValueRow icon={AtSign} label="地址" value="寄到未知地址的信" />
      )}
      {box.kind === "personal" && (
        <ValueRow icon={Kind} label="擁有者" value={whoText(box, data)} />
      )}
      <ValueRow icon={Mail} label="信件" value={`${box.messages} 封`} />
    </Section>
  );
}

function AccessForm({
  data,
  box,
  reload,
}: {
  data: MailboxAdminOverview;
  box: AdminMailbox;
  reload: () => void;
}) {
  const [roles, setRoles] = useState(box.roles);
  const [members, setMembers] = useState(box.members);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed = JSON.stringify([roles, members]) !== JSON.stringify([box.roles, box.members]);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await updateMailbox(box.id, box.revision, { roles, members });
      toast.success("已儲存，立即生效");
      reload();
    } catch (failure) {
      setError(mailboxError(failure, "暫時無法儲存。"));
      if (failure instanceof ApiError && failure.code === "mailbox_changed") reload();
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={(event) => void submit(event)}>
      <GrantsEditor
        data={data}
        roles={roles}
        members={members}
        onRoles={(next) => {
          setRoles(next);
          setError("");
        }}
        onMembers={(next) => {
          setMembers(next);
          setError("");
        }}
      />
      <SaveBar label="儲存" busy={busy} disabled={!changed} error={error} />
    </form>
  );
}

function SettingsTab({ box, reload }: { box: AdminMailbox; reload: () => void }) {
  const [label, setLabel] = useState(box.label);
  const [busy, setBusy] = useState(false);
  // submit() refuses a second save at once; 儲存 greys out only past 300 ms.
  const slow = useDelayedPending(busy);
  const [toggling, setToggling] = useState(false);
  const [error, setError] = useState("");
  async function toggle(enabled: boolean) {
    if (toggling) return;
    setToggling(true);
    try {
      await updateMailbox(box.id, box.revision, { enabled });
      toast.success(enabled ? "已啟用" : "已停用，新信改收進隔離匣");
    } catch (failure) {
      toast.error(mailboxError(failure, "暫時無法更新。"));
    } finally {
      reload();
      setToggling(false);
    }
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if (!dirty) return;
      await updateMailbox(box.id, box.revision, { label: next });
      toast.success("已儲存，立即生效");
      reload();
    } catch (failure) {
      setError(mailboxError(failure, "暫時無法儲存。"));
      if (failure instanceof ApiError && failure.code === "mailbox_changed") reload();
    } finally {
      setBusy(false);
    }
  }
  const next = label.trim();
  const dirty = next !== "" && next !== box.label;
  return (
    <>
      {box.kind !== "quarantine" && (
        <Section caption="狀態" info="停用後新信改收進隔離匣；既有信件保留，成員暫時看不到。">
          <ToggleRow
            label="啟用"
            checked={box.enabled}
            busy={toggling}
            onChange={(enabled) => void toggle(enabled)}
          />
        </Section>
      )}
      <form onSubmit={(event) => void submit(event)}>
        <Section
          caption="名稱"
          footer={error ? <span className="text-destructive">{error}</span> : undefined}
        >
          <FieldRow id="mailbox-label" label="名稱">
            <span className="flex items-center gap-2">
              <Input
                id="mailbox-label"
                value={label}
                onChange={(event) => {
                  setLabel(event.target.value);
                  setError("");
                }}
                required
                maxLength={80}
                className={insetControl}
              />
              {dirty && (
                <button
                  type="submit"
                  disabled={slow}
                  aria-busy={busy || undefined}
                  className="-mr-2 shrink-0 rounded-full px-2.5 py-2 text-[15px] font-semibold text-link hover:bg-muted disabled:opacity-50"
                >
                  儲存
                </button>
              )}
            </span>
          </FieldRow>
        </Section>
      </form>
    </>
  );
}
