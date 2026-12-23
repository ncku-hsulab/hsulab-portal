import { useCallback, useState } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { errorMessage } from "@/lib/errors";
import { getMachine, revokeGrant } from "../api/client";
import { isConnectError } from "../api/request";
import type { MachineDetail } from "../api/types";
import { useConnectRefresh } from "../lib/query";
import { announceApplied } from "../signing/review";
import { AccessSheet, type AccessResult } from "./access-sheet";
import { planAccess, type AccessEdit } from "./access-sign";
import {
  accessWords,
  mergeAccess,
  needsForm,
  whoName,
  type AccessRow,
  type MeshView,
} from "./access-model";
import { useMesh } from "./mesh-read";
import { meshNames } from "./mesh-rules";
import { namesFor } from "./names";
import { shareEdit, shareOf, stopEdit } from "./share";
import { ShareForm, type ShareChoice } from "./share-form";

/** The rows of 「誰可以使用」, and how much of the Mesh policy this person may read. */
export function useAccessRows(machine: MachineDetail) {
  const [mesh, retry] = useMesh(machine);
  const state = mesh.status === "ready" ? mesh.value : null;
  const view: MeshView = !state ? "unknown" : state.joined ? state.grants : "none";
  return {
    rows: mergeAccess(machine, view, meshNames(machine)),
    mesh: state,
    loading: mesh.status === "loading",
    error: mesh.status === "error" ? mesh : null,
    retry,
  };
}

type Run = {
  title: string;
  edit: (options: { renew: boolean }) => AccessEdit;
  /** A share that did not exist before: 復原 stops it. */
  fresh?: boolean;
  onDone?: () => void;
  onCancel?: () => void;
};

/** Signs one change to who may reach the machine, and says how it went. */
export function useAccessEdit(machine: MachineDetail) {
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
    if (applied)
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
    sheet: run && (
      <AccessSheet
        title={run.title}
        purpose={run.title}
        description={machine.name}
        load={load}
        onClose={() => {
          run.onCancel?.();
          setRun(null);
        }}
        onDone={finish}
      />
    ),
  };
}

/** Everything done to a share, wherever it is done: a new one, editing, finishing, stopping. */
export function useSharing(
  machine: MachineDetail,
  { rows, mesh }: Pick<ReturnType<typeof useAccessRows>, "rows" | "mesh">,
) {
  const [form, setForm] = useState<{ row?: AccessRow; service?: string } | null>(null);
  const [signing, setSigning] = useState(false);
  const [ending, setEnding] = useState<{ row: AccessRow; onDone?: () => void } | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useConnectRefresh();
  const access = useAccessEdit(machine);

  const open = (seed: { row?: AccessRow; service?: string } = {}) => {
    setSigning(false);
    setForm(seed);
  };
  function submit({ share, turnOn, row }: ShareChoice) {
    setSigning(true);
    access.start({
      title: "確認分享",
      edit: ({ renew }) => shareEdit(share, { turnOn, renew }),
      fresh: !row,
      onDone: () => setForm(null),
      // Back to the form as it was.
      onCancel: () => setSigning(false),
    });
  }
  /** What is still missing, signed as the share stands; the form only when something is to choose. */
  function finish(row: AccessRow) {
    if (needsForm(row)) return open({ row });
    access.start({
      title: "完成分享",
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
      setEnding(null);
      if (signedRest)
        access.start({
          title: `停止與 ${whoName(row)} 分享`,
          edit: () => stopEdit(row.key, row.name),
          onDone,
        });
      else {
        toast.success("已送出");
        onDone?.();
      }
    } catch (failure) {
      toast.error(errorMessage(failure, "暫時無法停止分享。"));
    } finally {
      setBusy(false);
      void refresh();
    }
  }
  const others = rows.some((row) => row.who.type === "role");

  return {
    open,
    finish,
    renew,
    stop: (row: AccessRow, onDone?: () => void) => setEnding({ row, onDone }),
    element: (
      <>
        {form && (
          <ShareForm
            key={form.row?.key ?? "new"}
            machine={machine}
            rows={rows}
            row={form.row}
            service={form.service}
            open={!signing}
            onClose={() => setForm(null)}
            onSubmit={submit}
          />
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
                  `「${accessWords(ending.row)}」會停止，進行中的連線會中斷。`,
                  signedRest && "舊的連接埠授權需要 Passkey。",
                  // Who does not read the Mesh rules cannot see, or stop, what is only there.
                  !mesh && "只寫在連線規則裡的連接埠，要由擁有者停止。",
                  ending.row.who.type === "user" && others && "透過角色的存取不受影響。",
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
  const known = new Set(revocable(machine, row));
  return row.mesh.some((rule) => !known.has(rule.id));
};
