import { ArrowDown, ArrowUp, Link2, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  createApplicationLink,
  deleteApplicationLink,
  reorderApplicationLinks,
  updateApplicationLink,
} from "@/api/client";
import { isAssignedRole, type AdminApp } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { EditSheet } from "@/components/edit-sheet";
import { Field, Group, RoleChips, settingsInput } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { listClass, roleChoices, roleText } from "./app-shared";

type Link = AdminApp["links"][number];
/** Runs one change, reports it and reloads; true when it worked. */
type Run = (action: () => Promise<unknown>, success: string, failure: string) => Promise<boolean>;

const MAX_LINKS = 10;

export const hostOf = (url: string) => {
  try {
    const parsed = new URL(url);
    return `${parsed.host}${parsed.pathname === "/" ? "" : parsed.pathname}`;
  } catch {
    return url;
  }
};

/**
 * More addresses of one app (區網, 外部網址, …) shown in 我的應用 next to the main one. Each can
 * be limited to some roles; otherwise it follows who sees the app.
 */
export function AppLinks({ app, busy, run }: { app: AdminApp; busy: boolean; run: Run }) {
  // undefined: closed; null: a new link.
  const [editing, setEditing] = useState<Link | null | undefined>(undefined);
  const [session, setSession] = useState(0);
  const links = app.links;
  const open = (link: Link | null) => {
    setSession((value) => value + 1);
    setEditing(link);
  };
  const move = (index: number, by: -1 | 1) => {
    const ids = links.map((link) => link.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved!);
    void run(() => reorderApplicationLinks(app.id, ids), "已更新順序", "暫時無法調整順序。");
  };

  return (
    <Group
      title="連結"
      info="在我的應用的卡片上，主要網址之外的其他入口，例如區網位址。只決定顯示，不保護目的網址。"
    >
      {links.length > 0 && (
        <ul aria-label="連結" className={`${listClass} mb-2`}>
          {links.map((link, index) => (
            <li key={link.id} className="flex min-h-16 items-center gap-1 pr-2">
              <button
                type="button"
                onClick={() => open(link)}
                className="flex min-w-0 flex-1 items-center gap-3.5 self-stretch px-4 py-3 text-left transition-colors hover:bg-accent/60 focus-visible:bg-accent/60 focus-visible:outline-none"
              >
                <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted text-foreground/80">
                  <Link2 className="size-[18px]" aria-hidden />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[15px] font-medium">{link.label}</span>
                  <span className="block truncate text-[13px] text-muted-foreground">
                    <span className="font-mono">{hostOf(link.url)}</span>
                    {link.roles.length > 0 && ` · ${roleText(link.roles)}`}
                  </span>
                </span>
              </button>
              {links.length > 1 && (
                <>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-10 rounded-full text-muted-foreground"
                    aria-label={`${link.label}往上移`}
                    disabled={busy || index === 0}
                    onClick={() => move(index, -1)}
                  >
                    <ArrowUp />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-10 rounded-full text-muted-foreground"
                    aria-label={`${link.label}往下移`}
                    disabled={busy || index === links.length - 1}
                    onClick={() => move(index, 1)}
                  >
                    <ArrowDown />
                  </Button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
      {links.length < MAX_LINKS ? (
        <Button
          variant="ghost"
          className="w-full justify-start rounded-2xl px-4"
          disabled={busy}
          onClick={() => open(null)}
        >
          <Plus />
          新增連結
        </Button>
      ) : (
        <p className="px-1 text-xs text-muted-foreground">最多 {MAX_LINKS} 個連結。</p>
      )}
      <LinkSheet
        key={session}
        app={app}
        link={editing ?? null}
        open={editing !== undefined}
        busy={busy}
        run={run}
        onOpenChange={(next) => !next && setEditing(undefined)}
      />
    </Group>
  );
}

function LinkSheet({
  app,
  link,
  open,
  busy,
  run,
  onOpenChange,
}: {
  app: AdminApp;
  link: Link | null;
  open: boolean;
  busy: boolean;
  run: Run;
  onOpenChange: (open: boolean) => void;
}) {
  const [label, setLabel] = useState(link?.label ?? "");
  const [url, setUrl] = useState(link?.url ?? "");
  const [inherit, setInherit] = useState(!link || link.roles.length === 0);
  const [roles, setRoles] = useState<string[]>(link?.roles ?? []);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const otherRoles = roles.some((role) => !isAssignedRole(role));
  const nextRoles = inherit ? [] : roles;
  const input = { label: label.trim(), url: url.trim(), roles: nextRoles };
  const changed =
    !link ||
    input.label !== link.label ||
    input.url !== link.url ||
    nextRoles.join() !== link.roles.join();
  const invalid = !input.label || !input.url || (!inherit && roles.length === 0);

  async function save() {
    const done = await run(
      () =>
        link
          ? updateApplicationLink(app.id, link.id, {
              ...(input.label !== link.label ? { label: input.label } : {}),
              ...(input.url !== link.url ? { url: input.url } : {}),
              ...(nextRoles.join() !== link.roles.join() ? { roles: nextRoles } : {}),
            })
          : createApplicationLink(app.id, input),
      link ? "已儲存連結" : "已新增連結",
      "暫時無法儲存連結。",
    );
    if (done) onOpenChange(false);
  }

  return (
    <>
      <EditSheet
        open={open}
        onOpenChange={onOpenChange}
        title={link ? "編輯連結" : "新增連結"}
        submitLabel="儲存"
        busy={busy}
        disabled={!changed || invalid}
        onSubmit={() => void save()}
      >
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
          <Field id="link-label" label="名稱">
            <Input
              id="link-label"
              value={label}
              maxLength={40}
              required
              placeholder="例如：區網、外部網址"
              onChange={(event) => setLabel(event.target.value)}
              className={settingsInput}
            />
          </Field>
          <Field
            id="link-url"
            label="網址"
            info="完整網址或 IP:連接埠。區網位址可用 HTTP，其他一律 HTTPS。"
          >
            <Input
              id="link-url"
              value={url}
              maxLength={2048}
              required
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              placeholder="10.70.1.20:5000"
              onChange={(event) => setUrl(event.target.value)}
              className={`${settingsInput} font-mono`}
            />
          </Field>
          <div className="grid gap-3">
            <label
              htmlFor="link-inherit"
              className="flex min-h-16 cursor-pointer items-center gap-3 rounded-2xl bg-card px-4 py-3"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-medium">誰看得到：與應用相同</span>
                <span className="block text-[13px] text-muted-foreground">
                  {roleText(app.directoryRoles)}
                </span>
              </span>
              <Switch id="link-inherit" checked={inherit} onCheckedChange={setInherit} />
            </label>
            {!inherit && (
              <Field label="只給這些角色">
                <RoleChips
                  label="只給這些角色"
                  roles={roleChoices}
                  value={roles}
                  onChange={setRoles}
                />
                {otherRoles && (
                  <p className="px-1 text-xs text-warning">
                    含此介面不支援的角色，儲存會保留它們。
                  </p>
                )}
              </Field>
            )}
          </div>
          {link && (
            <Button
              variant="ghost"
              className="w-full justify-start rounded-2xl px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
              disabled={busy}
              onClick={() => setConfirmDelete(true)}
            >
              <Trash2 />
              刪除這個連結
            </Button>
          )}
        </div>
      </EditSheet>
      {link && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          destructive
          busy={busy}
          title={`刪除連結「${link.label}」？`}
          description="我的應用不再顯示這個入口；目的網址本身不受影響。"
          confirmLabel="刪除連結"
          onConfirm={() => {
            void run(
              () => deleteApplicationLink(app.id, link.id),
              "已刪除連結",
              "暫時無法刪除連結。",
            ).then((done) => {
              if (!done) return;
              setConfirmDelete(false);
              onOpenChange(false);
            });
          }}
        />
      )}
    </>
  );
}
