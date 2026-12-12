import { useEffect, useRef, useState } from "react";
import { Network } from "lucide-react";
import { toast } from "sonner";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { errorMessage } from "@/lib/errors";
import { getDeviceChain, getPolicyDraft } from "../api/client";
import { connectRequest } from "../api/request";
import type { MachineDetail } from "../api/types";
import {
  chainPasskeys,
  ownerChainProof,
  requestSignature,
  CeremonyCancelled,
} from "../signing/ceremony";
import { SigningError } from "../signing/document";
import { prepareMeshJoin } from "../signing/mesh";

async function prepare(machine: MachineDetail, signal: AbortSignal) {
  const [draft, chain] = await Promise.all([
    getPolicyDraft(machine.id, "mesh", signal),
    getDeviceChain(signal),
  ]);
  const review = await prepareMeshJoin(machine, draft);
  const [passkeys, chains] = await Promise.all([chainPasskeys(chain.keys), ownerChainProof(chain)]);
  if (
    !passkeys.some((k) => k.credentialId) ||
    !chains.length ||
    chain.userId !== machine.ownerUserId
  )
    throw new SigningError("mesh_passkey", "請先到「簽署裝置」啟用 Passkey。");
  return { ...review, passkeys, chains };
}

export function MeshEnrollment({ machine }: { machine: MachineDetail }) {
  const pending = useRef<AbortController | null>(null);
  const signing = useRef(false);
  const [review, setReview] = useState<Awaited<ReturnType<typeof prepare>>>();
  const [open, setOpen] = useState(false);
  const [allow, setAllow] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => pending.current?.abort(), []);
  function close() {
    pending.current?.abort();
    pending.current = null;
    signing.current = false;
    setOpen(false);
  }
  function start() {
    if (pending.current) return;
    const op = new AbortController();
    pending.current = op;
    setAllow(true);
    setBusy(false);
    setReview(undefined);
    setError("");
    setOpen(true);
    void prepare(machine, op.signal).then(
      (value) => {
        if (!op.signal.aborted) setReview(value);
      },
      (err) => {
        if (!op.signal.aborted) setError(errorMessage(err, "無法取得機器資料，請稍後再試。"));
      },
    );
  }
  async function submit() {
    const op = pending.current;
    if (!op || !review || signing.current) return;
    signing.current = true;
    setBusy(true);
    setError("");
    const input = allow ? review.allow : review.deny;
    try {
      const sig = await requestSignature(input.challengeBytes, review.passkeys);
      if (op.signal.aborted) return;
      const result = await connectRequest(
        "/machines/" + encodeURIComponent(machine.id) + "/policy",
        {
          method: "POST",
          body: { payload: input.payload, signatures: [sig], chains: review.chains },
          signal: op.signal,
        },
      );
      if (op.signal.aborted) return;
      if (
        !result ||
        typeof result !== "object" ||
        !("headHash" in result) ||
        result.headHash !== input.headHash
      )
        throw new SigningError("mesh_response", "無法核對儲存結果，請重新開啟設定。");
      close();
      toast.success("已儲存 Connect 2 設定");
    } catch (e) {
      if (!op.signal.aborted && !(e instanceof CeremonyCancelled))
        setError(errorMessage(e, "無法儲存，請重新開啟設定。"));
    } finally {
      if (!op.signal.aborted) {
        signing.current = false;
        setBusy(false);
      }
    }
  }
  return (
    <>
      <ActionRow icon={Network} label="設定 Connect 2" onClick={start} />
      <EditSheet
        open={open}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        title="設定 Connect 2"
        busy={busy}
        disabled={!review}
        error={error}
        submitLabel="用 Passkey 確認"
        onSubmit={() => void submit()}
      >
        <Section caption="這台機器">
          <ValueRow label="名稱" value={machine.name} />
          <ValueRow label="內部位址" value={review?.address ?? (error ? "—" : "讀取中…")} />
        </Section>
        {review && (
          <Section
            caption="連線權限"
            footer={
              allow
                ? "同帳號的個人機器可連入所有 TCP、UDP 連接埠，也可以 ping。SSH 登入需另外授權。"
                : "其他機器不會因此取得連線權限。"
            }
          >
            <ToggleRow
              label="允許我的其他機器連入"
              checked={allow}
              onChange={setAllow}
              disabled={busy}
            />
          </Section>
        )}
      </EditSheet>
    </>
  );
}
