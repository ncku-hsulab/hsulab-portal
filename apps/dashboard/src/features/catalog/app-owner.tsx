import { useQuery } from "@tanstack/react-query";
import { PageState } from "@ncku-hsulab/ui/loading";
import { RowSkeleton } from "@ncku-hsulab/ui/skeleton";
import { UserRound, UsersRound } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { AdminApp } from "@/api/contract";
import {
  ApiError,
  appOwnerErrors,
  getAppOwnerCandidates,
  updateApplication,
  type AppOwnerCandidate,
  type AppOwnerRoleCandidate,
} from "@/api/client";
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { FieldRow, insetControl, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";

/** A refused hand-off in one line; other failures keep their own message. */
export function ownerErrorMessage(failure: unknown): string {
  if (failure instanceof ApiError && failure.code && appOwnerErrors[failure.code])
    return appOwnerErrors[failure.code]!;
  return errorMessage(failure, "暫時無法變更負責人。");
}

/**
 * 負責人 of an app of any kind (設定): always one person or one role whose holders all manage
 * it; the lab's apps belong to the 管理員 role. Its owner and admins may hand it on. An owner who
 * hands it to someone else no longer manages it and leaves the page (to a role they hold, they
 * keep managing it). A route's sign-in app follows the route (the server keeps them together).
 */
export function AppOwner({
  app,
  role,
  reload,
  onHandedOff,
}: {
  app: AdminApp;
  /** 管理主控台: an admin; 我的工作區: the owner. */
  role: "admin" | "owner";
  reload: () => void;
  /** The owner handed it away: the page is no longer theirs. */
  onHandedOff: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [session, setSession] = useState(0);
  return (
    <Section label="負責人">
      <NavigationRow
        icon={app.owner.kind === "role" ? UsersRound : UserRound}
        title="負責人"
        info={ownerInfo[role]}
        value={app.owner.name}
        onClick={() => {
          setSession((current) => current + 1);
          setOpen(true);
        }}
      />
      <OwnerSheet
        key={session}
        app={app}
        role={role}
        open={open}
        onOpenChange={setOpen}
        onSaved={(owner) => {
          setOpen(false);
          toast.success(`已交給 ${owner.name}`);
          if (role === "owner" && !owner.keepsIt) onHandedOff();
          else reload();
        }}
      />
    </Section>
  );
}

const ownerInfo = {
  owner:
    "交給別人後，你就不能再管理這個應用；交給你所在的角色，角色裡的人都能管理。對方會收到通知。",
  admin: "可交給任何人或角色；交給「管理員」就由所有管理員管理。新負責人會收到通知。",
} as const;

type Kind = "person" | "role";
const kinds = [
  { value: "person", label: "人員" },
  { value: "role", label: "角色" },
] as const;

/** A choice in the sheet: `person:<id>` or `role:<id>`. */
const keyOf = (owner: { kind: Kind; id: string }) => `${owner.kind}:${owner.id}`;

function OwnerSheet({
  app,
  role,
  open,
  onOpenChange,
  onSaved,
}: {
  app: AdminApp;
  role: "admin" | "owner";
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `keepsIt`: handed to a role, so its owner (who holds it) still manages the app. */
  onSaved: (owner: { name: string; keepsIt: boolean }) => void;
}) {
  const current = keyOf(app.owner);
  const [kind, setKind] = useState<Kind>(app.owner.kind);
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState(current);
  // Names of what was picked, so the choice keeps its name while the results change.
  const [names, setNames] = useState<Record<string, { name: string; hint?: string }>>(() => ({
    [current]: { name: app.owner.name },
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [term]);
  // People are searched; roles are few, so they are simply all listed (the unfiltered answer).
  const candidates = useQuery({
    queryKey: ["admin", "apps", app.id, "owner-candidates", kind === "person" ? search : ""],
    queryFn: ({ signal }) => getAppOwnerCandidates(app.id, kind === "person" ? search : "", signal),
    enabled: open,
    placeholderData: (previous) => previous,
  });
  const found =
    kind === "person"
      ? (candidates.data?.people ?? []).map((person: AppOwnerCandidate) => ({
          value: `person:${person.id}`,
          label: person.name,
          hint: person.username || undefined,
        }))
      : (candidates.data?.roles ?? []).map((team: AppOwnerRoleCandidate) => ({
          value: `role:${team.id}`,
          label: team.name,
          hint: `${team.members} 人`,
        }));

  async function save() {
    setBusy(true);
    setError("");
    const [picked, id = ""] = choice.split(":");
    try {
      await updateApplication(app.id, {
        owner: picked === "role" ? { roleId: id } : { personId: id },
      });
      onSaved({ name: names[choice]?.name ?? "新負責人", keepsIt: picked === "role" });
    } catch (failure) {
      setError(ownerErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  // The current owner and the one picked stay listed (in their kind) even when the search no
  // longer finds them.
  const kept = [...new Set([current, choice])]
    .filter((key) => key.startsWith(`${kind}:`) && !found.some((item) => item.value === key))
    .flatMap((key) =>
      names[key] ? [{ value: key, label: names[key]!.name, hint: names[key]!.hint }] : [],
    );
  const options = [...kept, ...found];
  const empty =
    kind === "person"
      ? search
        ? `找不到「${search}」`
        : "沒有可以交給的成員"
      : "你不在任何角色裡";
  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title="負責人"
      info={ownerInfo[role]}
      submitLabel="儲存"
      busy={busy}
      disabled={choice === current}
      error={error}
      onSubmit={() => void save()}
    >
      <Section>
        <FieldRow label="交給">
          <Segmented label="交給" value={kind} options={kinds} onChange={setKind} />
        </FieldRow>
        {kind === "person" && (
          <FieldRow id="owner-search" label="搜尋">
            <input
              id="owner-search"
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
        )}
      </Section>
      <Section caption={kind === "person" ? "成員" : "角色"}>
        <PageState
          status={candidates.isPending ? "loading" : "ready"}
          skeleton={<RowSkeleton leading={kind === "person" ? "avatar" : "none"} />}
        >
          {candidates.isError ? (
            <ValueRow label={errorMessage(candidates.error, "目前無法讀取名單。")} />
          ) : options.length === 0 ? (
            <ValueRow label={empty} muted />
          ) : (
            <ChoiceRows
              name="app-owner"
              value={choice}
              onChange={(next) => {
                setChoice(next);
                const option = found.find((item) => item.value === next);
                if (option)
                  setNames((known) => ({
                    ...known,
                    [next]: { name: option.label, ...(option.hint ? { hint: option.hint } : {}) },
                  }));
                setError("");
              }}
              options={options}
            />
          )}
        </PageState>
      </Section>
    </EditSheet>
  );
}
