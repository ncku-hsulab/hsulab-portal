import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { PageState } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { errorMessage } from "@/lib/errors";
import { loadRoles } from "@/features/operations/roles/client";
import { getMachine, revokeGrant } from "../api/client";
import { isConnectError } from "../api/request";
import type { MachineDetail } from "../api/types";
import { useConnectRefresh } from "../lib/query";
import type { MeshGrant } from "../signing/mesh";
import { PasskeyGate } from "../signing/passkey-gate";
import { announceApplied } from "../signing/review";
import { AccessSheet, type AccessResult } from "./access-sheet";
import { planAccess, type AccessEdit, type AccessSigningIO } from "./access-sign";
import {
  portsOf,
  rowWords,
  mergeAccess,
  needsForm,
  whoName,
  type AccessRow,
  type MeshView,
} from "./access-model";
import { canSignMesh, readMesh, useMesh } from "./mesh-read";
import { meshNames, portText, sourceKey } from "./mesh-rules";
import { namesFor } from "./names";
import { finishBoundEdit, shareEdit, shareOf, stopEdit } from "./share";
import { ShareForm, type ShareAsk, type ShareChoice } from "./share-form";

/**
 * The rules name a role by its ID alone, and Connect names only those of its own shares. A lab
 * machine's rules are read by administrators, who may read Portal's roles too.
 */
function useRuleNames(machine: MachineDetail, view: MeshView) {
  const names = meshNames(machine);
  const unnamed =
    Array.isArray(view) &&
    (view as readonly MeshGrant[]).some(
      ({ grantee }) => grantee.type === "role" && !names.has(sourceKey(grantee)),
    );
  const roles = useQuery({
    queryKey: ["admin", "roles"],
    queryFn: ({ signal }) => loadRoles(signal),
    enabled: unnamed && machine.kind === "LAB",
  });
  for (const role of roles.data ?? [])
    if (!names.has(`role/${role.id}`)) names.set(`role/${role.id}`, role.name);
  return names;
}

/** The rows of 「誰可以使用」, and how much of the Mesh policy this person may read. */
export function useAccessRows(machine: MachineDetail) {
  const [mesh, retry] = useMesh(machine);
  const state = mesh.status === "ready" ? mesh.value : null;
  const view: MeshView = !state ? "unknown" : state.joined ? state.grants : "none";
  // An old SSH share keeps the first Mesh policy from being proposed: then there are no rules yet.
  const unproposed = mesh.status === "error" && mesh.code === "mesh_review_required";
  return {
    rows: mergeAccess(machine, view, useRuleNames(machine, view)),
    mesh: state,
    loading: mesh.status === "loading",
    error: mesh.status === "error" ? mesh : null,
    /** Everything a share gives is known here, so it can be edited without losing or adding to it. */
    known: state !== null || unproposed,
    /** An old SSH share without an account has to be finished first. */
    unproposed,
    /** Connect does not show this person the rules: only a signer reads them. */
    hidden: !canSignMesh(machine) || (mesh.status === "ready" && !mesh.value),
    refreshing: mesh.status === "ready" && mesh.refreshing,
    retry,
  };
}
type Shares = ReturnType<typeof useAccessRows>;

type Run = {
  title: string;
  edit: (options: { renew: boolean }) => AccessEdit;
  /** A share that did not exist before: 復原 stops it. */
  fresh?: boolean;
  uploadPolicy?: AccessSigningIO["uploadPolicy"];
  /** The page says how it went. */
  quiet?: boolean;
  onDone?: () => void;
  onCancel?: () => void;
};

/** Signs one change to who may reach the machine, and says how it went. */
export function useAccessEdit(machine: Pick<MachineDetail, "id" | "name" | "online">) {
  const [run, setRun] = useState<(Run & { edits: Map<boolean, AccessEdit> }) | null>(null);
  const refresh = useConnectRefresh();
  const { id } = machine;
  const load = useCallback(
    async ({ session, renew }: { session: boolean; renew: boolean }) => {
      // One edit for the whole ceremony: planned again, it keeps the grant ID it already used.
      const edit = run!.edits.get(renew) ?? run!.edit({ renew });
      run!.edits.clear();
      run!.edits.set(renew, edit);
      return planAccess(await getMachine(id), edit, namesFor, { session });
    },
    [run, id],
  );
  function finish({ signed, applied }: AccessResult) {
    const grantId = [...run!.edits.values()][0]?.grantId;
    void refresh();
    if (run!.quiet) {
      // Said by the page.
    } else if (applied)
      announceApplied({
        machine: machine.name,
        applied,
        grant: run!.fresh,
        undo:
          run!.fresh && grantId ? () => revokeGrant(id, grantId).then(() => refresh()) : undefined,
      });
    else if (signed)
      toast.success(machine.online ? "已儲存" : `已儲存 · ${machine.name} 上線後生效`);
    else toast.message("已經是這樣，沒有變更");
    run!.onDone?.();
    setRun(null);
  }
  return {
    start: (next: Run) => setRun({ ...next, edits: new Map() }),
    /** Closes the sheet: what it was for is over. */
    stop: () => setRun(null),
    sheet: run && (
      <AccessSheet
        title={run.title}
        purpose={run.title}
        description={machine.name}
        load={load}
        uploadPolicy={run.uploadPolicy}
        onClose={() => {
          run.onCancel?.();
          setRun(null);
        }}
        onDone={finish}
      />
    ),
  };
}

/** What the form starts with, and who hears how it ended. */
type FormSeed = {
  row?: AccessRow;
  service?: string;
  ask?: ShareAsk;
  /** Uploads the machine policy as the answer to a request. */
  uploadPolicy?: AccessSigningIO["uploadPolicy"];
  onDone?: () => void;
  onClose?: () => void;
};

/** Everything done to a share, wherever it is done: a new one, editing, finishing, stopping. */
export function useSharing(machine: MachineDetail, shares: Shares) {
  const { rows, mesh, known, hidden } = shares;
  const [form, setForm] = useState<FormSeed | null>(null);
  const [signing, setSigning] = useState(false);
  const [ending, setEnding] = useState<{ row: AccessRow; onDone?: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useConnectRefresh();
  const access = useAccessEdit(machine);

  const open = (seed: FormSeed = {}) => {
    setSigning(false);
    setForm(seed);
  };
  const close = () => {
    form?.onClose?.();
    setForm(null);
  };
  function submit({ share, turnOn, row }: ShareChoice) {
    setSigning(true);
    access.start({
      title: form?.uploadPolicy ? "核准請求" : "確認分享",
      edit: ({ renew }) => shareEdit(share, { turnOn, renew }),
      fresh: !row,
      uploadPolicy: form?.uploadPolicy,
      // A request's own page says how it went.
      quiet: Boolean(form?.ask),
      onDone: () => {
        form?.onDone?.();
        setForm(null);
      },
      // Back to the form as it was.
      onCancel: () => setSigning(false),
    });
  }
  /** What is still missing, signed as the share stands; the form only when something is to choose. */
  function finish(row: AccessRow) {
    if (needsForm(row) || !known) return open({ row });
    // An approved request is a grant of its own, which the share does not touch.
    if (row.missing.length && row.missing.every((item) => item === "bound"))
      return access.start({
        title: "完成核准",
        edit: () => finishBoundEdit(row.bound.map((grant) => grant.id)),
      });
    access.start({
      title: row.missing.length ? "完成分享" : "顯示在對方的機器清單",
      edit: ({ renew }) => shareEdit(shareOf(row), { turnOn: true, renew }),
    });
  }
  const renew = (row: AccessRow) =>
    access.start({
      title: "重新啟用",
      edit: () => shareEdit(shareOf(row), { renew: true }),
    });

  const signedRest = ending ? stopNeedsSignature(machine, ending.row) : false;
  async function stop() {
    if (!ending) return;
    const { row, onDone } = ending;
    setBusy(true);
    try {
      for (const grantId of revocable(machine, row))
        await revokeGrant(machine.id, grantId).catch((failure: unknown) => {
          // Stopped already, here or elsewhere.
          if (!isConnectError(failure) || failure.code !== "grant_revoked") throw failure;
        });
      // Asked again, not taken from the page: what only a signature ends may be newer than it.
      const left = await rulesLeft(machine, row.key).catch((failure: unknown) => {
        throw new StopUnread(errorMessage(failure, "暫時讀不到連線規則。"));
      });
      setEnding(null);
      if (left.length)
        access.start({
          title: `停止與 ${whoName(row)} 分享`,
          edit: () => stopEdit(row.key, row.name),
          onDone,
          onCancel: () =>
            toast.warning("還有連接埠沒停止", { description: portText(portsOf(left)) }),
        });
      else {
        toast.success("已送出", {
          description: machine.online ? undefined : `${machine.name} 離線，上線時會先套用這項。`,
        });
        onDone?.();
      }
    } catch (failure) {
      if (failure instanceof StopUnread)
        toast.error(failure.message, { description: "連接埠可能還開著，請再試一次。" });
      else toast.error(errorMessage(failure, "暫時無法停止分享。"));
    } finally {
      setBusy(false);
      void refresh();
    }
  }
  const others =
    rows.some((row) => row.who.type === "role") ||
    (mesh?.joined && mesh.grants.some((grant) => grant.grantee.type === "group"));
  const signer = (row: AccessRow) =>
    machine.policy?.signers.some((item) => item.userId === row.who.id);
  // As it stands now: the rules may have arrived after the form was asked for.
  const editing = form?.row && (rows.find((row) => row.key === form.row!.key) ?? form.row);

  return {
    open,
    /** Closes the form and its signature: what they were for is over. */
    cancel: () => {
      access.stop();
      setForm(null);
    },
    finish,
    renew,
    stop: (row: AccessRow, onDone?: () => void) => setEnding({ row, onDone }),
    element: (
      <>
        {form && (
          <RulesFirst machine={machine} shares={shares} onClose={close}>
            <ShareForm
              key={form.row?.key ?? "new"}
              machine={machine}
              rows={rows}
              row={editing}
              service={form.service}
              ask={form.ask}
              open={!signing}
              onClose={close}
              onSubmit={submit}
            />
          </RulesFirst>
        )}
        {access.sheet}
        <ConfirmDialog
          open={ending !== null}
          onOpenChange={(next) => !next && setEnding(null)}
          destructive
          busy={busy}
          title={ending ? `停止與 ${whoName(ending.row)} 分享 ${machine.name}？` : ""}
          description={
            ending
              ? [
                  `「${rowWords(ending.row)}」會停止，進行中的連線會中斷。`,
                  signedRest && "舊的連接埠授權需要 Passkey。",
                  // Who does not read the Mesh rules cannot see, or stop, what is only there.
                  hidden &&
                    `只寫在連線規則裡的連接埠，要由${machine.kind === "LAB" ? "能簽署的管理員" : "擁有者"}停止。`,
                  ending.row.who.type === "user" && others && "透過角色或群組的存取不受影響。",
                  signer(ending.row) && "對方也是簽署者，那部分不受影響。",
                ]
                  .filter(Boolean)
                  .join("")
              : ""
          }
          confirmLabel="停止分享"
          onConfirm={() => void stop()}
        />
      </>
    ),
  };
}

/**
 * The form in front of a share, once everything the share gives is known: edited from half of it,
 * a share would lose its ports, or outlast an end that was not shown.
 */
function RulesFirst({
  machine,
  shares: { known, hidden, error, refreshing, retry },
  onClose,
  children,
}: {
  machine: MachineDetail;
  shares: Shares;
  onClose: () => void;
  children: ReactNode;
}) {
  // Decided once: a later read never takes the form away from under someone.
  const [ready, setReady] = useState(known);
  if (known && !ready) setReady(true);
  if (ready) return children;
  const wait = (
    <EditSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title="分享"
      description={machine.name}
      submitLabel="繼續"
      disabled
      onSubmit={() => undefined}
    >
      <PageState
        status={!refreshing && (error || hidden) ? "error" : "loading"}
        message={error?.message ?? "只有簽署這台機器的管理員可以分享。"}
        onRetry={retry}
        skeleton={<ListSkeleton variant="value" caption rows={3} />}
      >
        {null}
      </PageState>
    </EditSheet>
  );
  // A lab administrator reads the rules only once their own signing is on.
  return hidden ? (
    <PasskeyGate purpose="分享" onCancel={onClose}>
      <OnMount run={retry} />
      {wait}
    </PasskeyGate>
  ) : (
    wait
  );
}

function OnMount({ run }: { run: () => void }) {
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, when the gate opens
  useEffect(run, []);
  return null;
}

/** The rules could not be read after the rest was stopped: nothing is claimed about them. */
class StopUnread extends Error {}

/** What still gives this person or role something after every unsigned stop. */
export async function rulesLeft(machine: MachineDetail, key: string): Promise<MeshGrant[]> {
  try {
    const mesh = await readMesh(machine);
    if (!mesh?.joined) return [];
    return mesh.grants.filter((grant) => sourceKey(grant.grantee) === key);
  } catch (failure) {
    // The machine has no Mesh policy yet, so there is no rule of theirs.
    if (isConnectError(failure) && failure.code === "mesh_review_required") return [];
    throw failure;
  }
}

/** The grants of a row that Connect stops without a signature: its own, and those a rule came from. */
export function revocable(machine: Pick<MachineDetail, "grants">, row: AccessRow): string[] {
  const rules = new Set(row.mesh.map((rule) => rule.id));
  const live = new Set([...row.grants, ...row.bound].map((grant) => grant.id));
  return machine.grants
    .filter((grant) => !grant.revokedAt && (live.has(grant.id) || rules.has(grant.id)))
    .map((grant) => grant.id);
}

/** Some Mesh rules have no such grant: only a signature removes them. */
export const stopNeedsSignature = (machine: Pick<MachineDetail, "grants">, row: AccessRow) => {
  // One stopped a moment ago counts too: the page may still show its rule.
  const known = new Set(machine.grants.map((grant) => grant.id));
  return row.mesh.some((rule) => !known.has(rule.id));
};
