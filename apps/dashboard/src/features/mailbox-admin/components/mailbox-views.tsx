import { Inbox, MailX, Plus, ShieldAlert, Tag, UserRound, UsersRound } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { ApiError } from "@/api/client";
import { DrillList } from "@/components/drill-list";
import { Breakable, Chip, ResourceList } from "@/components/resource-list";
import { InfoTip } from "@/components/info-tip";
import { PageHeader, RefreshButton } from "@/components/page-layout";
import { Group, SaveBar, SubHeader, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { errorMessage } from "@/lib/errors";
import {
  mailboxErrors,
  updateMailbox,
  type AdminMailbox,
  type MailboxAdminOverview,
  type MailboxKind,
} from "../client";
import { viewPath, type MailboxSection, type View } from "../lib/views";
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

export function OverviewView({
  data,
  go,
  reload,
}: {
  data: MailboxAdminOverview;
  go: (view: View) => void;
  reload: () => void;
}) {
  const open = (href: string) => go({ name: "mailbox", id: href.split("/").at(-1)! });
  const groups: { kind: MailboxKind; title: string }[] = [
    { kind: "shared", title: "共用信箱" },
    { kind: "personal", title: "個人信箱" },
    { kind: "quarantine", title: "隔離匣" },
  ];
  const hasQuarantine = data.mailboxes.some((box) => box.kind === "quarantine" && box.enabled);
  return (
    <>
      <PageHeader
        title={
          <>
            信箱管理
            <InfoTip label="信箱管理" className="ml-1.5 -translate-y-0.5">
              @{data.domain} 的收件地址與誰能讀。寄到沒有設定地址的信，一律收進隔離匣。
            </InfoTip>
          </>
        }
        actions={
          <>
            <RefreshButton onClick={reload} />
            <Button className="rounded-full" onClick={() => go({ name: "new" })}>
              <Plus />
              新增信箱
            </Button>
          </>
        }
      />
      {!hasQuarantine && (
        <p className="mb-6 flex items-center gap-2 rounded-2xl bg-warning-soft px-4 py-3 text-sm text-warning">
          <ShieldAlert className="size-4 shrink-0" aria-hidden />
          尚未設定隔離匣，寄到未知地址的信無處可放。
        </p>
      )}
      {groups.map(({ kind, title }) => {
        const boxes = data.mailboxes.filter((box) => box.kind === kind);
        if (!boxes.length && kind !== "shared") return null;
        return (
          <Group key={kind} title={`${title} · ${boxes.length}`}>
            {boxes.length ? (
              <ResourceList
                label={title}
                onOpen={open}
                items={boxes.map((box) => ({
                  href: viewPath({ name: "mailbox", id: box.id }),
                  icon: box.enabled ? kindMeta[box.kind].icon : MailX,
                  title: box.label,
                  address: box.address ?? "未知收件人",
                  detail: whoText(box, data),
                  chips: [
                    ...(box.enabled ? [] : [{ label: "已停用" }]),
                    { label: `${box.messages} 封信` },
                  ],
                  muted: !box.enabled,
                }))}
              />
            ) : (
              <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
                還沒有共用信箱
              </p>
            )}
          </Group>
        );
      })}
    </>
  );
}

export function MailboxView({
  data,
  box,
  go,
  reload,
}: {
  data: MailboxAdminOverview;
  box: AdminMailbox;
  go: (view: View) => void;
  reload: () => void;
}) {
  const [busy, setBusy] = useState(false);
  async function toggle(enabled: boolean) {
    if (busy) return;
    setBusy(true);
    try {
      await updateMailbox(box.id, box.revision, { enabled });
      toast.success(enabled ? "已啟用" : "已停用，新信改收進隔離匣");
    } catch (failure) {
      toast.error(mailboxError(failure, "暫時無法更新。"));
    } finally {
      reload();
      setBusy(false);
    }
  }
  const Kind = kindMeta[box.kind].icon;
  const section = (name: MailboxSection) =>
    viewPath({ name: "section", id: box.id, section: name });
  return (
    <>
      <SubHeader back="信箱管理" onBack={() => go({ name: "overview" })} title={box.label} />

      {/* The address and who reads it, at a glance. */}
      <section aria-label="信箱內容" className="mb-5 rounded-3xl bg-card p-5 ring-1 ring-border/70">
        <div className="flex flex-wrap gap-1.5">
          <Chip label={box.enabled ? "啟用中" : "已停用"} tone={box.enabled ? "good" : "neutral"} />
          <Chip label={kindMeta[box.kind].label} tone="info" />
          <Chip label={`${box.messages} 封信`} />
        </div>
        <p className="mt-4 text-[12px] text-muted-foreground">收件地址</p>
        <p className="mt-1 font-mono text-[18px] font-semibold [overflow-wrap:anywhere]">
          <Breakable text={box.address ?? "寄到未知地址的信"} />
        </p>
        <p className="mt-4 text-[12px] text-muted-foreground">
          {box.kind === "personal" ? "擁有者" : "誰可以讀"}
        </p>
        <p className="mt-1 flex items-center gap-2 text-[15px]">
          <Kind className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          {whoText(box, data)}
        </p>
      </section>

      {box.kind !== "quarantine" && (
        <Group title="狀態" info="停用後新信改收進隔離匣；既有信件保留，成員暫時看不到。">
          <div className="overflow-hidden rounded-2xl border border-border bg-card">
            <SwitchRow
              id="mailbox-enabled"
              title="啟用"
              checked={box.enabled}
              disabled={busy}
              onChange={(enabled) => void toggle(enabled)}
            />
          </div>
        </Group>
      )}

      <Group
        title="設定"
        info={
          box.kind === "personal"
            ? "個人信箱只屬於擁有者，角色與管理員都不能讀；擁有者不能轉移。"
            : undefined
        }
      >
        <DrillList
          label="信箱設定"
          onOpen={(href) =>
            go({ name: "section", id: box.id, section: href.split("/").at(-1) as MailboxSection })
          }
          items={[
            { href: section("name"), icon: Tag, title: "名稱", summary: box.label },
            ...(box.kind === "personal"
              ? []
              : [
                  {
                    href: section("access"),
                    icon: UsersRound,
                    title: "誰可以讀",
                    summary: grantSummary(box, data),
                  },
                ]),
          ]}
        />
      </Group>
    </>
  );
}

export function SectionView({
  data,
  box,
  section,
  back,
  reload,
}: {
  data: MailboxAdminOverview;
  box: AdminMailbox;
  section: MailboxSection;
  back: () => void;
  reload: () => void;
}) {
  const [label, setLabel] = useState(box.label);
  const [roles, setRoles] = useState(box.roles);
  const [members, setMembers] = useState(box.members);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const changed =
    section === "name"
      ? label.trim() !== box.label
      : JSON.stringify([roles, members]) !== JSON.stringify([box.roles, box.members]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await updateMailbox(
        box.id,
        box.revision,
        section === "name" ? { label: label.trim() } : { roles, members },
      );
      toast.success("已儲存，立即生效");
      reload();
      back();
    } catch (failure) {
      setError(mailboxError(failure, "暫時無法儲存。"));
      if (failure instanceof ApiError && failure.code === "mailbox_changed") reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      {section === "name" ? (
        <>
          <SubHeader back={box.label} onBack={back} title="名稱" />
          <div className="grid gap-2">
            <Label htmlFor="mailbox-label" className="text-[13px] text-muted-foreground">
              名稱
            </Label>
            <Input
              id="mailbox-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              required
              maxLength={80}
              className="h-12 rounded-xl bg-card text-[15px]"
            />
          </div>
        </>
      ) : (
        <>
          <SubHeader
            back={box.label}
            onBack={back}
            title="誰可以使用"
            info="可讀：看信、標記已讀與星號。可管理：再加上移到垃圾桶、還原與永久刪除，影響所有成員。"
          />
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
        </>
      )}
      <SaveBar label="儲存" busy={busy} disabled={!changed} error={error} />
    </form>
  );
}
