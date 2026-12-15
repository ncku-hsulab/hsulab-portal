import { useEffect, useMemo, useRef, useState } from "react";
import { Network, Plus } from "lucide-react";
import { toast } from "sonner";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { CheckRows } from "@ncku-hsulab/ui/choice-rows";
import { ActionRow, CopyRow, NavigationRow, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";
import { canonicalize } from "@/lib/connect-jcs";
import { getDeviceChain, getPolicyDraft } from "../api/client";
import { list, obj, str } from "../api/parse";
import { connectRequest, isConnectError } from "../api/request";
import type { MachineDetail } from "../api/types";
import {
  chainPasskeys,
  ownerChainProof,
  requestSignature,
  CeremonyCancelled,
} from "../signing/ceremony";
import { SigningError } from "../signing/document";
import { openMeshPolicy, type MeshGrant, type MeshPolicy } from "../signing/mesh";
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
  const [draft, chain, groups] = await Promise.all([
    getPolicyDraft(machine.id, "mesh", signal),
    getDeviceChain(signal),
    isAdmin ? groupOptions(machine.id, signal).catch(() => []) : [],
  ]);
  const policy = await openMeshPolicy(machine, draft, isAdmin);
  const [keys, chains] = await Promise.all([chainPasskeys(chain.keys), ownerChainProof(chain)]);
  const passkeys = keys.filter((k) => k.credentialId && !chain.retiredKeyIds.includes(k.keyId));
  if (
    !passkeys.length ||
    !chains.length ||
    (machine.kind === "PERSONAL" && chain.userId !== machine.ownerUserId)
  )
    throw new SigningError("mesh_passkey", "請先到「簽署裝置」啟用 Passkey。");
  const names = new Map<string, string>();
  for (const signer of machine.policy?.signers ?? [])
    if (signer.name) names.set("user/" + signer.userId, signer.name);
  for (const g of machine.grants)
    if (g.granteeName) names.set(g.grantee.type + "/" + g.grantee.id, g.granteeName);
  for (const g of groups) names.set("group/" + g.id, g.name);
  return {
    policy,
    passkeys,
    chains,
    groups,
    names,
    address: draft.address,
    renewed: draft.enrollmentChanged,
  };
}

type Props = { machine: MachineDetail; isAdmin?: boolean; onSaved?: () => void };
type RowProps = Props & { label?: string; detail?: string };
type Draft = Awaited<ReturnType<typeof prepare>>;
type Review = Awaited<ReturnType<MeshPolicy["prepare"]>>;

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
        <Editor
          key={machine.id}
          machine={machine}
          isAdmin={isAdmin}
          onSaved={onSaved}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

function Editor({ machine, isAdmin = false, onSaved, close }: Props & { close: () => void }) {
  const [draft, setDraft] = useState<Draft>();
  const [grants, setGrants] = useState<MeshGrant[]>([]);
  const [fields, setFields] = useState<GrantFields>();
  const [adding, setAdding] = useState(false);
  const [review, setReview] = useState<Review>();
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
      const result = obj(
        await connectRequest("/machines/" + encodeURIComponent(target.id) + "/policy", {
          method: "POST",
          body: { payload: review.payload, signatures: [sig], chains: draft.chains },
          signal: op.signal,
        }),
      );
      if (op.signal.aborted) return;
      if (
        result.headHash !== review.headHash ||
        result.machineId !== target.id ||
        result.version !== draft.policy.version
      ) {
        setStale(true);
        throw new SigningError("mesh_response", "無法核對儲存結果，請重新開啟設定。");
      }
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
          <ReviewRows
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
            <IngressFields choices={choices} grants={grants} original={original} set={setGrants} />
          </>
        ))}
    </EditSheet>
  );
}

function IngressFields({
  grants,
  original,
  choices,
  set,
}: {
  grants: MeshGrant[];
  original: MeshGrant[];
  choices: ReturnType<typeof ingressChoices>;
  set: (next: MeshGrant[]) => void;
}) {
  const gateway = grants.find((g) => g.grantee.type === "gateway");
  const ports = gateway && gateway.ports !== "all" ? gateway.ports.map((p) => String(p.from)) : [];
  const accounts = grants.find((g) => g.grantee.type === "web-terminal")?.sshAccounts ?? [];
  const oldGateway = original.find((g) => g.grantee.type === "gateway")?.ports;
  const oldPorts = oldGateway && oldGateway !== "all" ? oldGateway.map((r) => String(r.from)) : [];
  const available = [...new Set([...choices.gateway.keys(), ...oldPorts, ...ports])];
  const oldAccounts = original.find((g) => g.grantee.type === "web-terminal")?.sshAccounts ?? [];
  const eligible = [...new Set([...choices.accounts, ...oldAccounts, ...accounts])];
  return (
    <>
      <Section caption="網址閘道" footer="取消後，該連接埠的對外網址將無法使用。">
        {available.length ? (
          <CheckRows
            value={ports}
            options={available.map((key) => ({
              key,
              label: choices.gateway.get(key) ?? "HTTP 服務",
              hint: "TCP " + key,
            }))}
            onChange={(values) => set(setIngress(grants, original, "gateway", values))}
          />
        ) : (
          <ValueRow label="尚無允許對外網址的服務" />
        )}
      </Section>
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

function ReviewRows({
  before,
  after,
  names,
  first,
}: {
  before: MeshGrant[];
  after: MeshGrant[];
  names: ReadonlyMap<string, string>;
  first: boolean;
}) {
  const previous = new Map(before.map((g) => [g.id, g]));
  const retained = new Set(after.map((g) => g.id));
  const removed = before.filter((g) => !retained.has(g.id));
  return (
    <>
      {!after.length && (
        <Section>
          <ValueRow label="不允許任何 Mesh 連線" />
        </Section>
      )}
      {[...after, ...removed].map((g) => {
        const prior = previous.get(g.id);
        const status = !retained.has(g.id)
          ? first
            ? "不加入"
            : "移除"
          : first || !prior
            ? "新增"
            : canonicalize(prior) === canonicalize(g)
              ? "保留"
              : "修改";
        const who = g.grantee;
        return (
          <Section key={g.id} caption={status + " · " + sourceName(who, names)}>
            {"id" in who && <CopyRow label="來源 ID" value={who.id} stack />}
            {g.deviceKey && <CopyRow label="僅限裝置" value={g.deviceKey} stack />}
            {who.type === "user" && <CopyRow label="身分金鑰" value={who.chainRootKeyId} stack />}
            {g.ports === "all" || !g.ports.length ? (
              <ValueRow label={portText(g.ports)} />
            ) : (
              g.ports.map((p, i) => (
                <ValueRow
                  key={i}
                  label={p.proto}
                  value={p.from === p.to ? String(p.from) : p.from + "–" + p.to}
                />
              ))
            )}
            {g.sshAccounts?.map((a) => (
              <ValueRow key={a} label="SSH 帳號" value={a} />
            ))}
            {!g.sshAccounts?.length && g.ports === "all" && (
              <ValueRow label="SSH 登入" value="未開放" />
            )}
            <ValueRow label="生效時間" value={new Date(g.startsAt).toLocaleString("zh-TW")} stack />
            {g.expiresAt && (
              <ValueRow
                label="到期時間"
                value={new Date(g.expiresAt).toLocaleString("zh-TW")}
                stack
              />
            )}
            {g.idleExpiry && <ValueRow label="閒置失效" value={g.idleExpiry + " 天"} />}
          </Section>
        );
      })}
    </>
  );
}
