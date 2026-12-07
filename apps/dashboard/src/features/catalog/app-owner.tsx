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

const NONE = "none";

/** A refused hand-off in one line; other failures keep their own message. */
export function ownerErrorMessage(failure: unknown): string {
  if (failure instanceof ApiError && failure.code && appOwnerErrors[failure.code])
    return appOwnerErrors[failure.code]!;
  return errorMessage(failure, "暫時無法變更負責人。");
}

/**
 * 負責人 of an app of any kind (設定): one person, or a team role whose holders all manage it.
 * Its owner and admins may hand it on. An owner who hands it to someone else no longer manages
 * it and leaves the page (to a role they hold, they keep managing it); an admin may also set it
 * to 無.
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
        icon={app.owner?.kind === "role" ? UsersRound : UserRound}
        title="負責人"
        info={ownerInfo[role]}
        value={app.owner?.name ?? "無"}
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
          toast.success(owner ? `已交給 ${owner.name}` : "已設為無負責人");
          if (role === "owner" && !owner?.keepsIt) onHandedOff();
          else reload();
        }}
      />
    </Section>
  );
}

const ownerInfo = {
  owner:
    "交給別人後，你就不能再管理這個應用；交給你所在的角色，角色裡的人都能管理。對方會收到通知。",
  admin: "可交給任何人或角色，或設為無。新負責人會收到通知。",
} as const;

type Kind = "person" | "role";
const kinds = [
  { value: "person", label: "人員" },
  { value: "role", label: "角色" },
] as const;

/** A choice in the sheet: `person:<id>`, `role:<id>` or 無. */
const keyOf = (owner: { kind: Kind; id: string } | null) =>
  owner ? `${owner.kind}:${owner.id}` : NONE;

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
  onSaved: (owner: { name: string; keepsIt: boolean } | null) => void;
}) {
  const current = keyOf(app.owner);
  const [kind, setKind] = useState<Kind>(app.owner?.kind ?? "person");
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState(current);
  // Names of what was picked, so the choice keeps its name while the results change.
  const [names, setNames] = useState<Record<string, { name: string; hint?: string }>>(() =>
    app.owner ? { [current]: { name: app.owner.name } } : {},
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [term]);
  const candidates = useQuery({
    queryKey: ["admin", "apps", app.id, "owner-candidates", search],
    queryFn: ({ signal }) => getAppOwnerCandidates(app.id, search, signal),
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
    const [picked, id = ""] = choice === NONE ? [NONE] : choice.split(":");
    try {
      await updateApplication(app.id, {
        owner: choice === NONE ? null : picked === "role" ? { roleId: id } : { personId: id },
      });
      onSaved(
        choice === NONE
          ? null
          : { name: names[choice]?.name ?? "新負責人", keepsIt: picked === "role" },
      );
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
  const options = [
    ...(role === "admin" ? [{ value: NONE, label: "無", hint: "由管理員管理" }] : []),
    ...kept,
    ...found,
  ];
  const empty =
    kind === "person"
      ? search
        ? `找不到「${search}」`
        : "沒有可以交給的成員"
      : search
        ? `找不到「${search}」`
        : role === "admin"
          ? "還沒有角色，可在系統設定 › 角色建立"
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
        <FieldRow id="owner-search" label="搜尋">
          <input
            id="owner-search"
            type="search"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            placeholder={kind === "person" ? "名稱或帳號" : "角色名稱"}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="search"
            className={insetControl}
          />
        </FieldRow>
      </Section>
      <Section caption={kind === "person" ? "成員" : "角色"}>
        <PageState
          status={candidates.isPending ? "loading" : "ready"}
          skeleton={<RowSkeleton leading={kind === "person" ? "avatar" : "none"} />}
        >
          {candidates.isError ? (
            <ValueRow label={errorMessage(candidates.error, "目前無法讀取名單。")} />
          ) : found.length === 0 && kept.length === 0 ? (
            <>
              {role === "admin" && (
                <ChoiceRows
                  name="app-owner"
                  value={choice}
                  onChange={setChoice}
                  options={options}
                />
              )}
              <ValueRow label={empty} muted />
            </>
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
