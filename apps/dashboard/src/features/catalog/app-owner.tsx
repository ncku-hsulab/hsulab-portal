import { useQuery } from "@tanstack/react-query";
import { UserRound } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { AdminApp } from "@/api/contract";
import {
  ApiError,
  appOwnerErrors,
  getAppOwnerCandidates,
  updateApplication,
  type AppOwnerCandidate,
} from "@/api/client";
import { ChoiceRows } from "@/components/choice-rows";
import { EditSheet } from "@/components/edit-sheet";
import { FieldRow, insetControl, NavigationRow, Section, ValueRow } from "@/components/list";
import { errorMessage } from "@/lib/errors";

const NONE = "none";

/** A refused hand-off in one line; other failures keep their own message. */
export function ownerErrorMessage(failure: unknown): string {
  if (failure instanceof ApiError && failure.code && appOwnerErrors[failure.code])
    return appOwnerErrors[failure.code]!;
  return errorMessage(failure, "暫時無法變更負責人。");
}

/**
 * 負責人 of an app of any kind (設定): its owner and admins may hand it to someone else. An owner
 * who hands it away no longer manages it and leaves the page; an admin may also set it to 無.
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
        icon={UserRound}
        title="負責人"
        info={
          role === "owner"
            ? "交給另一位成員後，你就不能再管理這個應用。對方會收到通知。"
            : "可交給任何人，或設為無。新負責人會收到通知。"
        }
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
          if (role === "owner") onHandedOff();
          else reload();
        }}
      />
    </Section>
  );
}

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
  onSaved: (owner: { name: string } | null) => void;
}) {
  const current = app.owner?.id ?? NONE;
  const [term, setTerm] = useState("");
  const [search, setSearch] = useState("");
  const [choice, setChoice] = useState(current);
  // The last person picked, so the choice keeps its name while the results change.
  const [picked, setPicked] = useState<AppOwnerCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [term]);
  const people = useQuery({
    queryKey: ["admin", "apps", app.id, "owner-candidates", search],
    queryFn: ({ signal }) => getAppOwnerCandidates(app.id, search, signal),
    enabled: open,
    placeholderData: (previous) => previous,
  });
  const found = people.data ?? [];
  const known = (id: string) =>
    found.find((person) => person.id === id) ??
    (picked?.id === id ? picked : undefined) ??
    (app.owner?.id === id ? { id, name: app.owner.name, username: "" } : undefined);

  async function save() {
    setBusy(true);
    setError("");
    const ownerId = choice === NONE ? null : choice;
    try {
      await updateApplication(app.id, { ownerId });
      onSaved(ownerId ? { name: known(ownerId)?.name ?? "新負責人" } : null);
    } catch (failure) {
      setError(ownerErrorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  // The current owner and the one picked stay listed even when the search no longer finds them.
  const kept = [
    ...new Set([app.owner?.id, choice].filter((id): id is string => Boolean(id) && id !== NONE)),
  ]
    .filter((id) => !found.some((person) => person.id === id))
    .flatMap((id) => known(id) ?? []);
  const options = [
    ...(role === "admin" ? [{ value: NONE, label: "無", hint: "由管理員管理" }] : []),
    ...[...kept, ...found].map((person) => ({
      value: person.id,
      label: person.name,
      hint: person.username || undefined,
    })),
  ];
  return (
    <EditSheet
      open={open}
      onOpenChange={onOpenChange}
      title="負責人"
      info={
        role === "owner"
          ? "交給另一位成員後，你就不能再管理這個應用。對方會收到通知。"
          : "可交給任何人，或設為無。新負責人會收到通知。"
      }
      submitLabel="儲存"
      busy={busy}
      disabled={choice === current}
      error={error}
      onSubmit={() => void save()}
    >
      <Section inset label="搜尋成員">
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
      </Section>
      <Section inset caption="交給">
        {people.isPending ? (
          <ValueRow label="正在讀取…" busy />
        ) : people.isError ? (
          <ValueRow label={errorMessage(people.error, "目前無法讀取成員。")} />
        ) : options.length === 0 ? (
          <ValueRow label={search ? `找不到「${search}」` : "沒有可以交給的成員"} muted />
        ) : (
          <ChoiceRows
            name="app-owner"
            value={choice}
            onChange={(next) => {
              setChoice(next);
              setPicked(found.find((person) => person.id === next) ?? picked);
              setError("");
            }}
            options={options}
          />
        )}
      </Section>
    </EditSheet>
  );
}
