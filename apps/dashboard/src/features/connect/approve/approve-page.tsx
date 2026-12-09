import { useState } from "react";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { getDeviceChain, getPolicyDraft } from "../api/client";
import { Ceremony, CeremonyRoute, FlowHero, type StagePhase } from "../lib/ceremony-stage";
import { useConnect } from "../lib/query";
import { chainPasskeys, ownerChainProof } from "../signing/ceremony";
import { describeChange, type Review } from "../signing/describe";
import { fromBase64Url } from "../signing/bytes";
import { isHighRisk } from "../signing/high-risk";
import { isObject, parseStrict, type JsonObject } from "@/lib/connect-jcs";
import { openPolicyDraft, signingInput, SigningError, POLICY_TYPE } from "../signing/document";
import { SignStage } from "../signing/sign-stage";
import { kidWords } from "../machines/portal-key-pin";
import { sessionFor } from "../session/daemon-gate";
import {
  denySigningRequest,
  getSigningRequest,
  signSigningRequest,
  type SigningRequest,
} from "../session/signer";

/*
 * /connect/approve/<id> (PROTOCOL.md 12.3.6): another of the person's devices asked for a
 * signature it could not make. This device shows what the payload itself says, never the
 * server's labels alone, and signs it with its own signer: its session key under the usual
 * rules, or a Passkey. Connect only passes the signature back; the asking page uploads it.
 */

export function ApprovePage({ id, onDone }: { id: string; onDone: () => void }) {
  return (
    <CeremonyRoute>
      <ApproveFlow id={id} onDone={onDone} />
    </CeremonyRoute>
  );
}

const kindLabel: Record<string, string> = {
  "machine-policy": "機器的存取設定",
  "account-removal": "移除機器上的帳號",
  "portal-key-pin": "信任入口的新金鑰",
};

function ApproveFlow({ id, onDone }: { id: string; onDone: () => void }) {
  const [request, reload] = useConnect(["signing-request", id], (signal) =>
    getSigningRequest(id, signal),
  );
  const [denied, setDenied] = useState(false);
  const from = request.status === "ready" ? request.value.deviceLabel : "另一台裝置";
  const hero = (phase: StagePhase = "idle") => (
    <FlowHero
      from={{ kind: "computer", label: from }}
      to={{ kind: "chain", label: "你的帳號" }}
      link="核准"
      phase={phase}
    />
  );
  const ending = (title: string, line: string, tone: "good" | "quiet" | "stop") => (
    <Ceremony
      phase="done"
      stepKey={title}
      eyebrow="核准請求"
      title={title}
      done={{ tone, title, line, onDone }}
    />
  );
  if (denied) return ending("已拒絕", "沒有簽署任何內容。", "stop");
  if (request.status !== "ready")
    return (
      <Ceremony
        phase="idle"
        eyebrow="核准請求"
        hero={hero()}
        // Loading: the real frame at once, and a small spinner in the title's place only past
        // 300 ms (DESIGN.md §6.1); no loading sentence.
        title={
          request.status === "error" ? (
            "讀不到這個請求"
          ) : (
            <PendingIndicator pending label="正在讀取請求" />
          )
        }
        lead={request.status === "error" ? request.message : undefined}
        action={request.status === "error" ? { label: "再試一次", onClick: reload } : undefined}
        quiet={[{ label: "關閉", onClick: onDone }]}
        exit={onDone}
      />
    );
  const value = request.value;
  if (value.status === "SIGNED") return ending("已核准", "提出請求的裝置會接著套用。", "good");
  if (value.status === "DENIED") return ending("這個請求已拒絕", "沒有簽署任何內容。", "quiet");
  // Connect answers EXPIRED once the 5 minutes are over; the page re-reads on focus.
  if (value.status === "EXPIRED")
    return ending("這個請求已過期", "請在提出請求的裝置再試一次。", "quiet");
  return (
    <SignStage
      eyebrow={`來自 ${value.deviceLabel}`}
      machine={value.machineName ?? "你的機器"}
      hero={hero}
      signLabel="核准"
      doneTitle="已核准"
      backLabel="拒絕"
      onBack={() => {
        void denySigningRequest(id).finally(() => setDenied(true));
      }}
      prepare={() => prepareApproval(value)}
      submit={async (envelope) => {
        await signSigningRequest(id, envelope.signatures[0], envelope.chains ?? []);
      }}
      onFinish={onDone}
    />
  );
}

/** The review comes from the payload; a policy is compared with the machine's current version. */
async function prepareApproval(request: SigningRequest) {
  const document = parseStrict(new TextDecoder().decode(fromBase64Url(request.payload)));
  if (!isObject(document)) throw new SigningError("document_invalid", "請求的內容無效，沒有簽署。");
  const [input, chain] = await Promise.all([signingInput(document), getDeviceChain()]);
  // Signed exactly as asked: a payload that is not canonical is refused, never rewritten.
  if (input.payload !== request.payload)
    throw new SigningError("payload_not_canonical", "請求的內容格式不正確，沒有簽署。");
  const [passkeys, chains] = await Promise.all([chainPasskeys(chain.keys), ownerChainProof(chain)]);
  let review: Review = {
    sentence: [{ text: kindLabel[request.documentKind] ?? "簽署一份文件" }],
    rows: [],
    also: [],
    risks: [],
    from: 0,
    to: 0,
  };
  let base: JsonObject | null = null;
  // Keys to trust: the same six words per key that the asking screen shows.
  if (document.type === "hsulab.portal-key-pin/1" && Array.isArray(document.kids))
    review = {
      ...review,
      rows: document.kids
        .filter((kid): kid is string => typeof kid === "string")
        .map((kid, index) => ({ label: `金鑰 ${index + 1}`, value: kidWords(kid) })),
    };
  if (document.type === POLICY_TYPE && typeof document.machineId === "string") {
    base = await openPolicyDraft(await getPolicyDraft(document.machineId));
    review = describeChange(base, document, {
      machine: request.machineName ?? "這台機器",
      person: (grantee) => grantee.id.slice(0, 8),
    });
  }
  return {
    input,
    chain: passkeys,
    chains,
    review,
    // Only when the machine's daemon accepts this device's browser signature (MIN_SESSION_DAEMON).
    session:
      typeof document.machineId === "string"
        ? await sessionFor([document.machineId], {
            highRisk: document.type === POLICY_TYPE ? isHighRisk(base, document) : true,
          })
        : undefined,
  };
}
