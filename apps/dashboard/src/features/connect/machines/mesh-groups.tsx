import { useEffect, useRef, useState } from "react";
import { Network, Plus, RefreshCw } from "lucide-react";
import { toast } from "sonner";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { Input } from "@ncku-hsulab/ui/input";
import {
  ActionRow,
  CopyRow,
  FieldRow,
  Section,
  ToggleRow,
  insetControl,
} from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";
import { list, obj, str } from "../api/parse";
import { connectRequest, isConnectError } from "../api/request";
import type { Machine } from "../api/types";
import { useConnect } from "../lib/query";
import { CeremonyCancelled } from "../signing/ceremony";
import {
  groupEditorSession,
  signMeshGroup,
  type MeshGroupDraft,
  type PreparedMeshGroup,
} from "../signing/mesh-group";
import { PasskeyGate } from "../signing/passkey-gate";

function summary(value: unknown) {
  const row = obj(value);
  const version = Number(row.version);
  if (!Number.isSafeInteger(version) || version < 1) throw new Error("invalid group version");
  return {
    groupId: str(row.groupId),
    version,
    name: str(row.name),
    members: list(row.members, str),
    headHash: str(row.headHash),
  };
}
async function load(signal: AbortSignal) {
  return list(obj(await connectRequest("/mesh-groups", { signal })).items, summary);
}

export function MeshGroups({ machines }: { machines: Machine[] }) {
  const [groups, reload] = useConnect(["mesh-groups"], load);
  const [editing, setEditing] = useState<MeshGroupDraft>();
  return (
    <>
      <Section
        caption="機器群組"
        footer={
          groups.status === "error"
            ? groups.message
            : "兩台機器都開放群組連線後，才能透過群組互連。"
        }
      >
        {groups.status === "error" ? (
          <ActionRow icon={RefreshCw} label="重新載入" onClick={reload} />
        ) : (
          groups.status === "ready" && (
            <>
              {groups.value.map((g) => (
                <ActionRow
                  key={g.groupId}
                  icon={Network}
                  label={g.name + "（" + g.members.length + " 台）"}
                  onClick={() =>
                    setEditing({
                      groupId: g.groupId,
                      name: g.name,
                      version: g.version + 1,
                      prevHash: g.headHash,
                      members: g.members,
                    })
                  }
                />
              ))}
              <ActionRow
                icon={Plus}
                label="新增群組"
                onClick={() =>
                  setEditing({ groupId: crypto.randomUUID(), name: "", members: [], version: 1 })
                }
              />
            </>
          )
        )}
      </Section>
      {editing && (
        <PasskeyGate purpose="管理機器群組" onCancel={() => setEditing(undefined)}>
          <GroupEditor
            initial={editing}
            machines={machines}
            close={() => setEditing(undefined)}
            reload={reload}
          />
        </PasskeyGate>
      )}
    </>
  );
}

function GroupEditor({
  initial,
  machines,
  close,
  reload,
}: {
  initial: MeshGroupDraft;
  machines: Machine[];
  close: () => void;
  reload: () => void;
}) {
  const [draft, edit] = useState(initial);
  const [ready, prepare] = useState<{ draft: MeshGroupDraft; value: PreparedMeshGroup }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const op = useRef<AbortController | null>(null);
  const session = useRef<ReturnType<typeof groupEditorSession> | null>(null);
  const original = new Set(initial.members);
  const changed =
    draft.name.trim() !== initial.name ||
    draft.members.length !== initial.members.length ||
    draft.members.some((id) => !original.has(id));
  useEffect(() => {
    setError("");
    if (!changed || !draft.name.trim()) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      session.current ??= groupEditorSession();
      void session.current.prepare({ ...draft, name: draft.name.trim() }, controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) prepare({ draft, value });
        },
        (e) => {
          if (!controller.signal.aborted)
            setError(errorMessage(e, "無法準備簽署，請重新開啟群組。"));
        },
      );
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [draft, changed]);
  useEffect(
    () => () => {
      op.current?.abort();
      session.current?.close();
      session.current = null;
    },
    [],
  );
  function cancel() {
    op.current?.abort();
    close();
  }
  async function save() {
    if (!ready || ready.draft !== draft || op.current) return;
    const controller = new AbortController();
    op.current = controller;
    setBusy(true);
    setError("");
    try {
      const body = await signMeshGroup(
        { ...draft, name: draft.name.trim() },
        ready.value,
        controller.signal,
      );
      controller.signal.throwIfAborted();
      const saved = summary(
        await connectRequest("/mesh-groups", { method: "POST", body, signal: controller.signal }),
      );
      if (controller.signal.aborted) return;
      if (
        saved.headHash !== ready.value.headHash ||
        saved.version !== draft.version ||
        saved.groupId !== draft.groupId
      )
        throw new Error("invalid group receipt");
      reload();
      close();
      toast.success("已儲存群組");
    } catch (e) {
      if (controller.signal.aborted) return;
      if (isConnectError(e) && e.httpStatus === 409) {
        reload();
        prepare(undefined);
        setError("群組已更新，請關閉後重新開啟。");
      } else if (!(e instanceof CeremonyCancelled))
        setError(errorMessage(e, "無法儲存群組，請稍後再試。"));
    } finally {
      if (!controller.signal.aborted) {
        op.current = null;
        setBusy(false);
      }
    }
  }
  const names = new Map(machines.map((m) => [m.id, m.name]));
  const ids = new Set([
    ...machines.filter((m) => !m.disabled).map((m) => m.id),
    ...initial.members,
  ]);
  const selected = new Set(draft.members);
  const removed = initial.members.filter((id) => !selected.has(id)).length;
  return (
    <EditSheet
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
      title={initial.version === 1 ? "新增群組" : "編輯群組"}
      busy={busy}
      disabled={!changed || ready?.draft !== draft}
      error={error}
      submitLabel="用 Passkey 確認"
      onSubmit={() => void save()}
    >
      <Section>
        <FieldRow id="mesh-group-name" label="名稱">
          <Input
            id="mesh-group-name"
            className={insetControl}
            value={draft.name}
            disabled={busy}
            onChange={(e) => edit({ ...draft, name: e.target.value })}
            autoComplete="off"
          />
        </FieldRow>
        {initial.version > 1 && <CopyRow label="群組 ID" value={initial.groupId} />}
      </Section>
      <Section
        caption={"成員機器（" + selected.size + " 台）"}
        footer={
          removed
            ? "移除 " + removed + " 台機器後，會中斷這些機器透過群組建立的連線。"
            : "加入後，到各機器的「分享」開放連接埠。"
        }
      >
        {Array.from(ids, (id) => (
          <ToggleRow
            key={id}
            label={names.get(id) ?? "已移除的機器 " + id.slice(0, 8)}
            checked={selected.has(id)}
            disabled={busy}
            onChange={(checked) =>
              edit({
                ...draft,
                members: checked ? [...draft.members, id] : draft.members.filter((m) => m !== id),
              })
            }
          />
        ))}
      </Section>
    </EditSheet>
  );
}
