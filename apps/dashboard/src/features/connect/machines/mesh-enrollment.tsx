import { useEffect, useMemo, useRef, useState } from "react";
import { Network, Plus } from "lucide-react";
import { toast } from "sonner";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { CheckRows } from "@ncku-hsulab/ui/choice-rows";
import { ActionRow, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";
import { canonicalize } from "@/lib/connect-jcs";
import { getPolicyDraft } from "../api/client";
import { list, obj, str } from "../api/parse";
import { connectRequest, isConnectError } from "../api/request";
import type { MachineDetail } from "../api/types";
import { requestSignature, CeremonyCancelled } from "../signing/ceremony";
import { SigningError } from "../signing/document";
import { openMeshPolicy, type MeshGrant, type PreparedMesh } from "../signing/mesh";
import { meshSigners, uploadMeshPolicy } from "../signing/mesh-sign";
import { PasskeyGate } from "../signing/passkey-gate";
import { connectPath } from "../views";
import { MeshReview } from "./mesh-review";
import {
  AddSource,
  GrantForm,
  editGrant,
  commitFields,
  type GroupOption,
  type GrantFields,
} from "./mesh-grant-fields";
import {
  ingressChoices,
  meshNames,
  newGrant,
  portText,
  setIngress,
  sourceKey,
  sourceName,
} from "./mesh-rules";

async function groupOptions(machineId: string, signal: AbortSignal): Promise<GroupOption[]> {
  const data = obj(await connectRequest("/mesh-groups", { signal }));
  return list(data.items, (item) => {
    const row = obj(item);
    return {
      id: str(row.groupId),
      name: str(row.name),
      member: list(row.members, str).includes(machineId),
    };
  });
}

async function prepare(machine: MachineDetail, isAdmin: boolean, signal: AbortSignal) {
  const [draft, signers, groups] = await Promise.all([
    getPolicyDraft(machine.id, "mesh", signal),
    meshSigners(signal),
    isAdmin ? groupOptions(machine.id, signal).catch(() => []) : [],
  ]);
  const policy = await openMeshPolicy(machine, draft, isAdmin);
  if (machine.kind === "PERSONAL" && signers.userId !== machine.ownerUserId)
    throw new SigningError("not_a_signer", "只有機器的擁有者可以變更連接埠分享。");
  const names = meshNames(machine);
  for (const g of groups) names.set("group/" + g.id, g.name);
  return {
    policy,
    passkeys: signers.passkeys,
    chains: signers.chains,
    groups,
    names,
    address: draft.address,
    renewed: draft.enrollmentChanged,
  };
}

type Props = { machine: MachineDetail; isAdmin?: boolean; onSaved?: () => void };
type RowProps = Props & { label?: string; detail?: string };
type Draft = Awaited<ReturnType<typeof prepare>>;

export function MeshEnrollment({
  machine,
  isAdmin = false,
  onSaved,
  label = "管理連接埠分享",
  detail = "指定對象、TCP 或 UDP 連接埠",
}: RowProps) {
  const [open, setOpen] = useState(false);
  if (!machine.capabilities.includes("sign") || (machine.kind === "LAB" ? !isAdmin : !machine.mine))
    return null;
  return (
    <>
      <ActionRow icon={Network} label={label} detail={detail} onClick={() => setOpen(true)} />
      {open && (
        <PasskeyGate purpose="分享連接埠" onCancel={() => setOpen(false)}>
          <Editor
            key={machine.id}
            machine={machine}
            isAdmin={isAdmin}
            onSaved={onSaved}
            close={() => setOpen(false)}
          />
        </PasskeyGate>
      )}
    </>
  );
}

function Editor({ machine, isAdmin = false, onSaved, close }: Props & { close: () => void }) {
  const [draft, setDraft] = useState<Draft>();
  const [grants, setGrants] = useState<MeshGrant[]>([]);
  const [fields, setFields] = useState<GrantFields>();
  const [adding, setAdding] = useState(false);
  const [review, setReview] = useState<PreparedMesh>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const signing = useRef(false);
  const [target] = useState(machine);
  useEffect(() => {
    const op = new AbortController();
    pending.current = op;
    void prepare(target, isAdmin, op.signal).then(
      (initial) => {
        if (op.signal.aborted) return;
        setDraft(initial);
        setGrants(initial.policy.grants);
      },
      (err) => {
        if (!op.signal.aborted) setError(errorMessage(err, "無法取得機器資料，請重新開啟設定。"));
      },
    );
    return () => op.abort();
  }, [target, isAdmin]);
  const changed = useMemo(
    () =>
      !!draft &&
      (draft.policy.version === 1 ||
        draft.renewed ||
        canonicalize(draft.policy.grants) !== canonicalize(grants)),
    [draft, grants],
  );
  const editing = fields && grants.some((g) => g.id === fields.grant.id);
  const names = draft?.names ?? new Map<string, string>();
  const choices = useMemo(() => ingressChoices(target), [target]);
  const original = draft?.policy.grants ?? [];
  function back() {
    if (signing.current) return;
    setError("");
    setFields(undefined);
    setAdding(false);
    setReview(undefined);
  }
  function cancel() {
    pending.current?.abort();
    close();
  }
  function add(grant: MeshGrant, name: string) {
    if (!draft || signing.current) return;
    const names = new Map(draft.names);
    names.set(sourceKey(grant.grantee), name);
    setDraft({ ...draft, names });
    setAdding(false);
    setFields(editGrant(grant));
  }
  async function submit() {
    const op = pending.current;
    if (!draft || !op || op.signal.aborted || signing.current || stale || adding) return;
    setError("");
    if (fields) {
      try {
        const grant = commitFields(fields);
        setGrants(
          editing ? grants.map((g) => (g.id === grant.id ? grant : g)) : [...grants, grant],
        );
        back();
      } catch (e) {
        setError(errorMessage(e, "請檢查連接埠。"));
      }
      return;
    }
    if (!changed) return;
    signing.current = true;
    setBusy(true);
    try {
      // Prepare the exact policy displayed on the review screen. The next
      // click starts WebAuthn synchronously, even on Safari.
      if (!review) {
        const snapshot = await draft.policy.prepare(grants);
        if (!op.signal.aborted) setReview(snapshot);
        return;
      }
      const sig = await requestSignature(review.challengeBytes, draft.passkeys);
      if (op.signal.aborted) return;
      try {
        await uploadMeshPolicy(
          target.id,
          draft.policy.version,
          review,
          sig,
          draft.chains,
          op.signal,
        );
      } catch (failure) {
        if (failure instanceof SigningError) setStale(true);
        throw failure;
      }
      if (op.signal.aborted) return;
      cancel();
      onSaved?.();
      toast.success(target.online ? "已更新連接埠分享" : "已儲存，機器上線後同步");
    } catch (e) {
      if (op.signal.aborted || e instanceof CeremonyCancelled) return;
      if (isConnectError(e) && e.httpStatus === 409) {
        setStale(true);
        setError("設定已變更，請關閉後重新開啟。");
      } else setError(errorMessage(e, "無法儲存，請重新開啟設定。"));
    } finally {
      if (!op.signal.aborted) {
        signing.current = false;
        setBusy(false);
      }
    }
  }

  const used = useMemo(() => new Set(grants.map((g) => sourceKey(g.grantee))), [grants]);
  const title = fields
    ? sourceName(fields.grant.grantee, names)
    : adding
      ? "選擇分享對象"
      : review
        ? "確認分享變更"
        : "連接埠分享";
  return (
    <EditSheet
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
      title={title}
      description={target.name + " · " + (draft?.address ?? (error ? "無法取得位址" : "讀取中…"))}
      busy={busy}
      disabled={!draft || stale || adding || (!fields && !changed)}
      error={error}
      submitLabel={adding ? undefined : fields ? "完成" : review ? "用 Passkey 確認" : "檢查變更"}
      onSubmit={() => void submit()}
    >
      {(adding || fields || review) && (
        <Section>
          <ActionRow label={fields ? "放棄這次編輯" : "返回編輯"} disabled={busy} onClick={back} />
        </Section>
      )}
      {draft?.renewed && !fields && !adding && (
        <Section footer="機器資料有更新，用 Passkey 確認後才會生效。">
          <ValueRow label="機器" value={target.name} />
        </Section>
      )}
      {draft &&
        (fields ? (
          <GrantForm
            fields={fields}
            services={target.services}
            onChange={setFields}
            eligible={fields.grant.grantee.type === "owner-machines" ? choices.owner : []}
            remove={
              editing
                ? () => {
                    setGrants(grants.filter((g) => g.id !== fields.grant.id));
                    back();
                  }
                : undefined
            }
          />
        ) : adding ? (
          <AddSource allowed={used} groups={draft.groups} add={add} />
        ) : review ? (
          <MeshReview
            before={original}
            after={review.grants}
            names={names}
            first={draft.policy.version === 1}
          />
        ) : (
          <>
            <Section
              caption="誰可以連到這台機器"
              info="透過 Mesh IP 或內部名稱連線。這裡的分享不會建立對外網址。"
            >
              {grants
                .filter((g) => !["web-terminal", "gateway"].includes(g.grantee.type))
                .map((g) => (
                  <NavigationRow
                    key={g.id}
                    title={sourceName(g.grantee, names)}
                    subtitle={
                      portText(g.ports) +
                      (g.sshAccounts?.length ? " · SSH " + g.sshAccounts.join("、") : "")
                    }
                    onClick={() => setFields(editGrant(g))}
                  />
                ))}
              {target.kind === "PERSONAL" && !used.has("owner-machines") && (
                <ActionRow
                  icon={Plus}
                  label="我的其他機器"
                  onClick={() =>
                    setFields(
                      editGrant(
                        original.find((g) => g.grantee.type === "owner-machines") ??
                          newGrant({ type: "owner-machines" }),
                      ),
                    )
                  }
                />
              )}
              <ActionRow
                icon={Plus}
                label="新增分享對象"
                detail="成員、角色或機器群組"
                onClick={() => setAdding(true)}
              />
            </Section>
            <IngressFields
              machine={target}
              edited={canonicalize(original) !== canonicalize(grants)}
              choices={choices}
              grants={grants}
              original={original}
              set={setGrants}
            />
          </>
        ))}
    </EditSheet>
  );
}

const inConsolePath = () => window.location.pathname.startsWith("/admin/");

/** The two entrances: the URL gateway's ports to read, the web terminal's accounts to choose. */
function IngressFields({
  machine,
  edited,
  grants,
  original,
  choices,
  set,
}: {
  machine: MachineDetail;
  edited: boolean;
  grants: MeshGrant[];
  original: MeshGrant[];
  choices: ReturnType<typeof ingressChoices>;
  set: (next: MeshGrant[]) => void;
}) {
  const gateway = grants.find((g) => g.grantee.type === "gateway")?.ports;
  const ports = gateway && gateway !== "all" ? gateway.map((range) => range.from) : [];
  const accounts = grants.find((g) => g.grantee.type === "web-terminal")?.sshAccounts ?? [];
  const oldAccounts = original.find((g) => g.grantee.type === "web-terminal")?.sshAccounts ?? [];
  const eligible = [...new Set([...choices.accounts, ...oldAccounts, ...accounts])];
  return (
    <>
      {ports.length > 0 && (
        <Section caption="網址閘道" info="每個服務的「允許使用對外網址」決定這裡有哪些連接埠。">
          {ports.map((port) => {
            const service = choices.gateway.get(String(port));
            const value = "TCP " + port;
            // A link would drop what is being edited, so it is one only before any change.
            return service && !edited ? (
              <NavigationRow
                key={port}
                title={service}
                value={value}
                href={connectPath(
                  { name: "machine", machine: machine.name, page: "service", service },
                  inConsolePath() ? "/admin/connect" : "/connect",
                )}
              />
            ) : (
              <ValueRow key={port} label={service ?? "HTTP 服務"} value={value} />
            );
          })}
        </Section>
      )}
      <Section caption="網頁終端機" footer="僅限原本可使用該 SSH 帳號的成員。">
        {eligible.length ? (
          <CheckRows
            value={accounts}
            options={eligible.map((key) => ({ key, label: key }))}
            onChange={(values) => set(setIngress(grants, original, "web-terminal", values))}
          />
        ) : (
          <ValueRow label="尚無可使用的 SSH 帳號" />
        )}
      </Section>
    </>
  );
}
