import { useQuery } from "@tanstack/react-query";
import { AppWindow, Pencil, Plus, Shield, Trash2, UserRound, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getUsers } from "@/api/client";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import {
  ActionRow,
  FieldRow,
  insetControl,
  NavigationRow,
  RowButton,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { PageState, useContentSwap } from "@ncku-hsulab/ui/loading";
import { ListSkeleton, RowSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import {
  addRoleMember,
  createRole,
  deleteRole,
  loadRole,
  loadRoles,
  removeRoleMember,
  renameRole,
  roleDeletion,
  roleErrorMessage,
  type Role,
  type RoleDeletion,
  type RoleDetail,
} from "./client";

/**
 * 系統設定 › 角色 (2026-12-04): team roles such as 影像組. A team role can be an app's 負責人
 * (everyone in it manages the app) and can limit who signs in to a 自架服務. member, admin and
 * website:* are fixed system roles, set on each person's account.
 */
export function RolesList({ open }: { open: (id: string) => void }) {
  const [roles, reload] = useResource(loadRoles, ["admin", "roles"], true, true);
  const [adding, setAdding] = useState(false);
  const swap = useContentSwap(roles.status === "loading");
  if (roles.status !== "ready" || swap.hold)
    return (
      <PageState
        status={swap.hold ? "loading" : roles.status}
        message={roles.status === "error" ? roles.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="navigation" caption groups={2} rows={3} />}
      />
    );
  const teams = roles.value.filter((role) => role.team);
  const system = roles.value.filter((role) => !role.team);
  return (
    <div className={swap.fade}>
      <Section
        caption="團隊角色"
        info="角色可以當應用的負責人，角色裡的人都能管理；也能限制誰可以登入自架服務。"
      >
        {teams.map((role) => (
          <NavigationRow
            key={role.id}
            icon={UsersRound}
            title={role.name}
            value={roleSummary(role)}
            onClick={() => open(role.id)}
          />
        ))}
        <ActionRow icon={Plus} label="新增角色" onClick={() => setAdding(true)} />
      </Section>
      <Section caption="系統角色" footer="在每個人的帳號設定。">
        {system.map((role) => (
          <ValueRow
            key={role.id}
            icon={Shield}
            label={role.name}
            detail={<span className="font-mono">{role.key}</span>}
            value={`${role.members} 人`}
          />
        ))}
      </Section>
      <NameSheet
        open={adding}
        onOpenChange={setAdding}
        title="新增角色"
        submitLabel="新增"
        onSubmit={async (name) => {
          const role = await createRole(name);
          toast.success(`已新增「${role.name}」`);
          reload();
          open(role.id);
        }}
      />
    </div>
  );
}

const roleSummary = (role: Pick<Role, "members" | "apps">) =>
  [`${role.members} 人`, role.apps ? `${role.apps} 個應用` : ""].filter(Boolean).join(" · ");

/** One team role: its people, the apps it owns, rename and delete. */
export function RoleView({
  id,
  onTitle,
  onDeleted,
}: {
  id: string;
  /** The role's name for the page header, once read. */
  onTitle: (name: string) => void;
  onDeleted: () => void;
}) {
  const [role, reload] = useResource(
    (signal) => loadRole(id, signal),
    ["admin", "roles", id],
    true,
    true,
  );
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [review, setReview] = useState<RoleDeletion | null>(null);
  const [reading, setReading] = useState(false);
  const name = role.status === "ready" ? role.value.name : null;
  useEffect(() => {
    if (name) onTitle(name);
  }, [name, onTitle]);
  const swap = useContentSwap(role.status === "loading");
  if (role.status !== "ready" || swap.hold)
    return (
      <PageState
        status={swap.hold ? "loading" : role.status}
        message={role.status === "error" ? role.message : undefined}
        onRetry={reload}
        skeleton={
          <div className="grid gap-6">
            <ListSkeleton variant="profile" caption rows={3} />
            <ListSkeleton variant="navigation" caption rows={2} />
          </div>
        }
      />
    );
  const detail = role.value;

  async function remove(person: RoleDetail["people"][number]) {
    setLeaving(person.id);
    try {
      await removeRoleMember(id, person.id);
      toast.success(`已將 ${person.name} 移出「${detail.name}」`);
      reload();
    } catch (failure) {
      toast.error(roleErrorMessage(failure, "暫時無法移出成員。"));
    } finally {
      setLeaving(null);
    }
  }

  async function openDeletion() {
    setReading(true);
    try {
      setReview(await roleDeletion(id));
    } catch (failure) {
      toast.error(roleErrorMessage(failure, "暫時無法讀取刪除的影響。"));
    } finally {
      setReading(false);
    }
  }

  return (
    <div className={swap.fade}>
      <Section caption="成員" footer="加入或移出後立即生效，對方會收到通知。">
        {detail.people.map((person) => (
          <ValueRow
            key={person.id}
            icon={UserRound}
            label={person.name}
            detail={person.status === "ACTIVE" ? person.username : `${person.username} · 未啟用`}
            trailing={
              <RowButton
                destructive
                label={`移出 ${person.name}`}
                busy={leaving === person.id}
                disabled={leaving !== null}
                onClick={() => void remove(person)}
              >
                移出
              </RowButton>
            }
          />
        ))}
        <ActionRow icon={Plus} label="加入成員" onClick={() => setAdding(true)} />
      </Section>
      <Section caption="負責的應用" info="在應用的設定 › 負責人選這個角色。">
        {detail.ownedApps.length ? (
          detail.ownedApps.map((app) => <ValueRow key={app.id} icon={AppWindow} label={app.name} />)
        ) : (
          <ValueRow label="還沒有應用" muted />
        )}
      </Section>
      <Section>
        <ActionRow icon={Pencil} label="重新命名" onClick={() => setRenaming(true)} />
        <ActionRow
          icon={Trash2}
          label="刪除角色"
          destructive
          busy={reading}
          onClick={() => void openDeletion()}
        />
      </Section>
      <MemberSheet
        open={adding}
        onOpenChange={setAdding}
        role={detail}
        onAdded={(person) => {
          setAdding(false);
          toast.success(`已將 ${person} 加入「${detail.name}」`);
          reload();
        }}
      />
      <NameSheet
        open={renaming}
        onOpenChange={setRenaming}
        title="重新命名"
        submitLabel="儲存"
        initial={detail.name}
        onSubmit={async (next) => {
          await renameRole(id, next);
          setRenaming(false);
          reload();
        }}
      />
      {review && (
        <DeletionReview
          open
          onOpenChange={(next) => !next && setReview(null)}
          title={`刪除「${review.name}」？`}
          {...roleDeletionLines(review)}
          confirmLabel="刪除角色"
          onDelete={async () => {
            try {
              await deleteRole(id);
              toast.success(`已刪除「${review.name}」`);
              onDeleted();
              return true;
            } catch (failure) {
              toast.error(roleErrorMessage(failure, "暫時無法刪除角色。"));
              return false;
            }
          }}
        />
      )}
    </div>
  );
}

/** What deleting a team role takes with it, as DeletionReview lists it. */
export function roleDeletionLines(impact: RoleDeletion) {
  const names = (items: { name: string }[]) => items.map((item) => `「${item.name}」`).join("、");
  const removed = [
    `角色「${impact.name}」${impact.members ? `，${impact.members} 人不再屬於它` : ""}`,
    ...(impact.accessApps.length ? [`${names(impact.accessApps)} 的登入限制不再包含它`] : []),
    ...(impact.directoryApps.length ? [`${names(impact.directoryApps)} 的可見範圍不再包含它`] : []),
    ...(impact.mailboxes.length ? [`信箱 ${names(impact.mailboxes)} 的存取不再包含它`] : []),
    ...(impact.links.length ? [`連結 ${names(impact.links)} 的可見範圍不再包含它`] : []),
  ];
  const kept = [
    impact.ownedApps.length
      ? `${names(impact.ownedApps)} 保留，改由管理員管理`
      : "沒有應用以它為負責人",
    "成員的帳號與其他角色不受影響",
  ];
  const wide = impact.ownedApps.length + impact.accessApps.length > 0;
  return {
    removed,
    kept,
    hold: wide,
    summary: `「${impact.name}」會刪除，${impact.ownedApps.length} 個應用改由管理員管理。`,
  };
}

function NameSheet({
  open,
  onOpenChange,
  title,
  submitLabel,
  initial = "",
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  submitLabel: string;
  initial?: string;
  onSubmit: (name: string) => Promise<void>;
}) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    if (open) {
      setName(initial);
      setError("");
    }
  }, [open, initial]);
  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title={title}
      submitLabel={submitLabel}
      busy={busy}
      disabled={!name.trim() || name.trim() === initial}
      error={error}
      onSubmit={() => {
        setBusy(true);
        setError("");
        onSubmit(name.trim())
          .catch((failure: unknown) => setError(roleErrorMessage(failure, "暫時無法儲存。")))
          .finally(() => setBusy(false));
      }}
    >
      <Section>
        <FieldRow id="role-name" label="名稱">
          <input
            id="role-name"
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
            }}
            maxLength={40}
            placeholder="影像組"
            autoFocus
            className={insetControl}
          />
        </FieldRow>
      </Section>
    </EditSheet>
  );
}

/** Adding a person: search the accounts, pick one. */
function MemberSheet({
  open,
  onOpenChange,
  role,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  role: RoleDetail;
  onAdded: (name: string) => void;
}) {
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [term]);
  useEffect(() => {
    if (open) {
      setTerm("");
      setChoice("");
      setError("");
    }
  }, [open]);
  const people = useQuery({
    queryKey: ["admin", "users", "role-member", search],
    queryFn: ({ signal }) => getUsers(search, undefined, signal, { status: "ACTIVE" }),
    enabled: open,
    placeholderData: (previous) => previous,
  });
  const inRole = new Set(role.people.map((person) => person.id));
  const found = (people.data?.items ?? []).filter((person) => !inRole.has(person.id));
  const picked = found.find((person) => person.id === choice);
  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title="加入成員"
      submitLabel="加入"
      busy={busy}
      disabled={!picked}
      error={error}
      onSubmit={() => {
        if (!picked) return;
        setBusy(true);
        setError("");
        addRoleMember(role.id, picked.id)
          .then(() => onAdded(picked.displayName))
          .catch((failure: unknown) => setError(roleErrorMessage(failure, "暫時無法加入。")))
          .finally(() => setBusy(false));
      }}
    >
      <Section>
        <FieldRow id="role-member-search" label="搜尋">
          <input
            id="role-member-search"
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder="名稱或帳號"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            className={insetControl}
          />
        </FieldRow>
      </Section>
      <Section caption="成員">
        <PageState
          status={people.isPending ? "loading" : "ready"}
          skeleton={<RowSkeleton leading="avatar" />}
        >
          {people.isError ? (
            <ValueRow label={errorMessage(people.error, "目前無法讀取成員。")} />
          ) : found.length === 0 ? (
            <ValueRow label={search ? `找不到「${search}」` : "沒有可以加入的人"} muted />
          ) : (
            <ChoiceRows
              name="role-member"
              value={choice}
              onChange={(next) => {
                setChoice(next);
                setError("");
              }}
              options={found.slice(0, 20).map((person) => ({
                value: person.id,
                label: person.displayName,
                hint: person.username,
              }))}
            />
          )}
        </PageState>
      </Section>
    </EditSheet>
  );
}
