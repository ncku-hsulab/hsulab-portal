import { authorizeComputer } from "@/features/app-kinds/copy";
import { useEffect, useState, type ReactNode } from "react";
import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { DataState } from "@/components/page-layout";
import { useResource } from "@/hooks/use-resource";
import {
  getDeviceChain,
  getDeviceLinkRequest,
  linkPendingDevice,
  listPendingLinks,
} from "../api/client";
import type { DeviceChain, DeviceLinkRequest } from "../api/types";
import { inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { Ceremony, CeremonyRoute, FlowHero, type StagePhase } from "../lib/ceremony-stage";
import { SignStage } from "../signing/sign-stage";
import {
  AddPasskeyStep,
  chainEnded,
  linkablePasskey,
  RestartSigningStep,
  rootCandidate,
  signingPasskeys,
} from "./chain-bootstrap";
import { Terminal, Words } from "../lib/ui";
import { chainPasskeys, portalChainPasskeys } from "../signing/ceremony";
import type { Review } from "../signing/describe";
import { openDeviceLinkDraft, ownerChain, signingInput } from "../signing/document";
import { keyWords } from "../signing/fingerprint";
import { keyIdOf } from "../signing/bytes";

/** `XXXX-XXXX`, as the CLI prints it, from whatever was typed or linked. */
export function normalizeLinkCode(code: string) {
  const plain = code.replace(/[-\s]/g, "").toUpperCase();
  return plain.length === 8 ? `${plain.slice(0, 4)}-${plain.slice(4)}` : plain;
}

/** Where a request stands for the person, with the clock: an unexpired PENDING is open. */
export function linkState(request: DeviceLinkRequest, now = Date.now()) {
  if (request.status === "LINKED") return "linked" as const;
  if (request.status === "EXPIRED" || Date.parse(request.expiresAt) <= now)
    return "expired" as const;
  return "pending" as const;
}

/** The review of the one signature: which computer, where in the chain. */
export function describeDeviceLink(label: string, emptyChain: boolean, position: number): Review {
  return {
    sentence: [{ text: `授權「${label}」管理你的 Connect 機器。` }],
    rows: [
      { label: "電腦", value: label },
      {
        label: "位置",
        value: emptyChain ? "第一台電腦，同時開啟這把 Passkey 的簽署" : `第 ${position + 1} 個`,
      },
    ],
    also: [],
    risks: ["加入後，這台電腦也能為你的機器簽署，並開放給別人使用。"],
    from: 0,
    to: 0,
  };
}

/**
 * /security/signing/link/<code> (PK-1): the computer that ran `hsulab device link` waits for this
 * page. Compare the six words, then one Passkey signs the device link Connect drafted. On an
 * empty chain the same passkey becomes the chain root.
 */
export function DeviceLinkPage(props: { code: string; onBack: () => void }) {
  return (
    <CeremonyRoute>
      <DeviceLinkFlow {...props} />
    </CeremonyRoute>
  );
}

function DeviceLinkFlow({ code, onBack }: { code: string; onBack: () => void }) {
  const normalized = normalizeLinkCode(code);
  const [request, reload] = useConnect(
    ["device-link", normalized],
    (signal) => getDeviceLinkRequest(normalized, signal),
    // The CLI usually approves within seconds; the page follows it closely.
    { refreshMs: 3_000 },
  );
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal));
  const [passkeys, reloadPasskeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const label = request.status === "ready" ? request.value.label : "這台電腦";
  const passkeyRequest = request.status === "ready" && request.value.kind === "PASSKEY";
  // A computer's request follows its CLI sign-in: name the second step so it reads as one
  // (登入帳號 ✓ → 授權這台電腦), not as signing in twice.
  const eyebrow = `${
    passkeyRequest
      ? "加入 Passkey"
      : `${authorizeComputer.steps.length}/${authorizeComputer.steps.length} ${authorizeComputer.title}`
  }${normalized ? ` · 代碼 ${normalized}` : ""}`;
  const hero = (phase: StagePhase = "idle") => (
    <FlowHero
      from={{ kind: passkeyRequest ? "passkey" : "computer", label }}
      to={{ kind: "chain", label: "你的帳號" }}
      link="加入"
      phase={phase}
    />
  );
  const ending = (
    title: string,
    line: string,
    tone: "good" | "quiet" | "stop",
    extra?: ReactNode,
  ) => (
    <Ceremony
      phase="done"
      stepKey={title}
      eyebrow={eyebrow}
      title={title}
      done={{ tone, title, line, onDone: onBack, children: extra }}
    />
  );
  const terminal = <Terminal lines={["hsulab device link"]} copy="hsulab device link" />;

  if (request.status === "error" && request.unreachable)
    return (
      <Ceremony
        phase="idle"
        eyebrow={eyebrow}
        hero={hero()}
        title="HsuLab Connect 暫時無法連線"
        lead="其他入口功能照常使用。我們會自動重試。"
        action={{ label: "再試一次", onClick: reload }}
        quiet={[{ label: "關閉", onClick: onBack }]}
        exit={onBack}
      />
    );
  if (request.status === "error" && request.httpStatus === 404)
    return ending(
      "找不到這個代碼",
      "在電腦上重新執行下面的指令，用它開啟的網址。",
      "quiet",
      terminal,
    );
  if (request.status !== "ready" || chain.status !== "ready")
    return (
      <Ceremony
        phase="idle"
        eyebrow={eyebrow}
        hero={hero()}
        title={
          request.status === "error" || chain.status === "error"
            ? "暫時無法讀取這個代碼"
            : "正在讀取…"
        }
        lead={
          request.status === "error"
            ? request.message
            : chain.status === "error"
              ? chain.message
              : undefined
        }
        action={{
          label: "再試一次",
          disabled: request.status === "loading" || chain.status === "loading",
          onClick: reload,
        }}
        quiet={[{ label: "關閉", onClick: onBack }]}
        exit={onBack}
      />
    );

  const value = request.value;
  const state = linkState(value, now);
  if (state === "linked")
    return ending(
      `「${value.label}」已能簽署`,
      value.kind === "PASSKEY" ? "之後可以直接用它簽署。" : "電腦上的 hsulab 會自動繼續。",
      "good",
    );
  if (state === "expired")
    return ending(
      "這個代碼已過期",
      "代碼只能在 10 分鐘內使用一次。請在電腦上重新執行，取得新的代碼。",
      "quiet",
      terminal,
    );
  return (
    <Pending
      eyebrow={eyebrow}
      hero={hero}
      request={value}
      chain={chain.value}
      passkeys={passkeys.status === "ready" ? passkeys.value : null}
      now={now}
      onLinked={reload}
      onPasskeyAdded={reloadPasskeys}
      onBack={onBack}
    />
  );
}

function Pending({
  eyebrow,
  hero,
  request,
  chain,
  passkeys,
  now,
  onLinked,
  onPasskeyAdded,
  onBack,
}: {
  eyebrow: string;
  hero: (phase?: StagePhase) => ReactNode;
  onBack: () => void;
  request: DeviceLinkRequest;
  chain: DeviceChain;
  passkeys: Passkey[] | null;
  now: number;
  onLinked: () => void;
  onPasskeyAdded: () => void;
}) {
  const [words, setWords] = useState<string[] | null>(null);
  const [different, setDifferent] = useState(false);
  const refresh = useConnectRefresh();
  // The words are computed here from the key itself, never taken from the server alone.
  useEffect(() => {
    let live = true;
    void keyWords(request.publicKey).then(
      (local) => live && setWords(local),
      () => live && setWords([]),
    );
    return () => void (live = false);
  }, [request.publicKey]);
  const draft = request.draft;
  const emptyChain = draft?.emptyChain === true;
  const chainHasPasskey = chain.keys.some((key) => key.kind === "PASSKEY" && !key.revokedAt);
  const agree = words !== null && words.join(" ") === request.words.join(" ");
  // Every signer was removed (2026-12-04, hsulab machine add right after the last Passkey was
  // revoked): nothing can approve the link, and Connect roots only an empty chain from a link. A
  // Passkey turns signing back on first (a reset), then this page approves with it.
  const ended = !emptyChain && chainEnded(chain);
  const root = emptyChain || ended ? rootCandidate(passkeys ?? []) : undefined;

  if (different)
    return (
      <Ceremony
        phase="done"
        stepKey="different"
        eyebrow={eyebrow}
        title="已取消，沒有加入任何裝置"
        done={{
          tone: "stop",
          title: "已取消，沒有加入任何裝置",
          line: "不是你執行的？查看 Passkey 與登入裝置。",
          onDone: onBack,
        }}
      />
    );
  if (words !== null && !agree)
    return (
      <Ceremony
        phase="done"
        stepKey="mismatch"
        eyebrow={eyebrow}
        title="指紋對不上，已停止"
        done={{
          tone: "stop",
          title: "指紋對不上，已停止",
          line: "HsuLab Connect 回報的指紋和這裡算出的不一致。沒有任何變更，請通知管理員。",
          onDone: onBack,
        }}
      />
    );
  // An empty or ended chain and no Passkey that can sign: add one here, then this page goes on.
  if ((emptyChain || ended) && passkeys !== null && !root)
    return (
      <AddPasskeyStep
        stepKey="passkey"
        eyebrow={eyebrow}
        hero={hero()}
        purpose={`核准「${request.label}」`}
        unsupported={passkeys.length}
        onAdded={onPasskeyAdded}
        onCancel={onBack}
      />
    );

  if (ended && root && request.kind !== "PASSKEY")
    return (
      <RestartSigningStep
        stepKey="restart"
        eyebrow={eyebrow}
        passkey={root}
        purpose={`核准「${request.label}」`}
        onDone={onLinked}
        onCancel={onBack}
      />
    );

  const wordsBlock = words ? (
    <div className="justify-self-center">
      <Words words={words} label="這台電腦的金鑰指紋" />
    </div>
  ) : (
    <DataState status="loading" rows={1} onRetry={() => undefined} />
  );
  const title =
    request.kind === "PASSKEY" ? `加入 Passkey「${request.label}」` : `授權「${request.label}」`;

  // The chain has keys but none of them is a Passkey: the browser cannot sign; the computer can.
  // A Passkey request is always approved from a computer of the chain (`hsulab device approve`).
  const passkeyRequest = request.kind === "PASSKEY";
  if (!draft || passkeyRequest || (!emptyChain && !chainHasPasskey))
    return (
      <Ceremony
        phase="idle"
        stepKey="compare"
        eyebrow={`${eyebrow} · ${inTime(request.expiresAt, now)}失效`}
        hero={hero()}
        title={title}
        lead={
          !draft
            ? "HsuLab Connect 沒有提供這個請求的簽署內容。重新整理後再試一次。"
            : passkeyRequest
              ? "在已加入的電腦上執行下面的指令，終端機會顯示同樣的字。"
              : "能簽署的只有電腦。在其中一台執行下面的指令。"
        }
        action={{ label: "完成", onClick: onBack }}
        quiet={[{ label: "不一樣，取消", onClick: () => setDifferent(true) }]}
        exit={() => setDifferent(true)}
      >
        {wordsBlock}
        {draft && (
          <Terminal
            lines={[`hsulab device approve ${request.code}`]}
            copy={`hsulab device approve ${request.code}`}
          />
        )}
      </Ceremony>
    );

  // One passkey ceremony: compare, then 「核准並加入簽名裝置」. On an empty chain the same
  // signature also makes the Passkey the chain root (`passkeyRoot`, PROTOCOL.md 12.1a PK-1).
  return (
    <SignStage
      // A new draft (the chain changed under it, e.g. turned back on above) is a new signature.
      key={draft.challenge}
      stepKey="compare"
      eyebrow={`${eyebrow} · ${inTime(request.expiresAt, now)}失效`}
      machine={request.label}
      hero={hero}
      title={title}
      lead={
        emptyChain && root
          ? `一樣才核准。這台電腦和 Passkey「${linkablePasskey(root).label}」會一起開啟簽署。`
          : `${authorizeComputer.lead}終端機上的字一樣才簽署。`
      }
      actionLabel="簽署"
      showResult={false}
      backLabel="不一樣，取消"
      onBack={() => setDifferent(true)}
      prepare={async () => {
        const links = chain.keys.flatMap((key) => key.links as { payload: string }[]);
        const head = emptyChain ? null : (await ownerChain(chain.userId, links)).head;
        const link = await openDeviceLinkDraft(draft, {
          userId: chain.userId,
          publicKey: request.publicKey,
          head,
        });
        const [input, signers] = await Promise.all([
          signingInput(link),
          // An empty chain is rooted by the Portal passkey that signs (implicit root).
          emptyChain
            ? portalChainPasskeys(signingPasskeys(passkeys ?? []))
            : chainPasskeys(chain.keys),
        ]);
        return {
          input,
          chain: signers,
          review: describeDeviceLink(request.label, emptyChain, draft.chainSeq),
        };
      }}
      submit={async (envelope) => {
        // Connect takes the link only byte for byte as drafted (`request_used` if raced).
        const signer = emptyChain
          ? (await portalChainPasskeys(signingPasskeys(passkeys ?? []))).find(
              (passkey) => passkey.keyId === envelope.signatures[0]?.keyId,
            )
          : undefined;
        await linkPendingDevice(
          request.code,
          { payload: envelope.payload, signatures: envelope.signatures },
          signer && { credentialId: signer.credentialId!, publicKey: signer.publicKey },
        );
      }}
      onFinish={() => {
        void refresh();
        onLinked();
      }}
    >
      {wordsBlock}
    </SignStage>
  );
}

/** How long the hand-off page waits for the computer's request before it says what to run. */
const HAND_OFF_WAIT_MS = 3 * 60_000;

/**
 * `/security/signing/link?key=<keyId>`: the tab that approved a CLI sign-in comes here (the CLI's
 * page sends it). The computer asks for a code right after its tokens arrive; this page opens that
 * request as soon as it exists, so the person stays on one page (signing UX, 2026-12-03). When the
 * computer joins on its own (a first chain without a Passkey) or was already in, it says so.
 */
export function DeviceLinkByKey(props: {
  keyId: string;
  onFound: (code: string) => void;
  onBack: () => void;
}) {
  return (
    <CeremonyRoute>
      <ByKeyFlow {...props} />
    </CeremonyRoute>
  );
}

function ByKeyFlow({
  keyId,
  onFound,
  onBack,
}: {
  keyId: string;
  onFound: (code: string) => void;
  onBack: () => void;
}) {
  const [pending, reloadPending] = useConnect(
    ["device-link-requests"],
    (signal) => listPendingLinks(signal),
    { refreshMs: 2_000 },
  );
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    refreshMs: 2_000,
  });
  const [inChain, setInChain] = useState(false);
  const [started] = useState(() => Date.now());
  const [now, setNow] = useState(started);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 5_000);
    return () => window.clearInterval(timer);
  }, []);
  const found =
    pending.status === "ready"
      ? pending.value.find((item) => item.kind === "CLI" && item.keyId === keyId)
      : undefined;
  useEffect(() => {
    if (found) onFound(found.code);
  }, [found, onFound]);
  useEffect(() => {
    if (chain.status !== "ready") return;
    let live = true;
    const active = chain.value.keys.filter((key) => !key.revokedAt);
    void Promise.all(active.map((key) => keyIdOf(key.publicKey))).then((ids) => {
      if (live && ids.includes(keyId)) setInChain(true);
    });
    return () => void (live = false);
  }, [chain, keyId]);

  const eyebrow = "核准新電腦";
  const hero = (
    <FlowHero
      from={{ kind: "computer", label: "這台電腦" }}
      to={{ kind: "chain", label: "你的帳號" }}
      link="加入"
      phase="idle"
    />
  );
  if (inChain)
    return (
      <Ceremony
        phase="done"
        stepKey="in-chain"
        eyebrow={eyebrow}
        title="這台電腦已能簽署"
        done={{
          tone: "good",
          title: "這台電腦已能簽署",
          line: "可以回到終端機。",
          onDone: onBack,
        }}
      />
    );
  if (now - started > HAND_OFF_WAIT_MS)
    return (
      <Ceremony
        phase="done"
        stepKey="no-request"
        eyebrow={eyebrow}
        title="沒有收到這台電腦的請求"
        done={{
          tone: "quiet",
          title: "沒有收到這台電腦的請求",
          line: "在電腦上執行下面的指令，用它開啟的網址。",
          onDone: onBack,
          children: <Terminal lines={["hsulab device link"]} copy="hsulab device link" />,
        }}
      />
    );
  return (
    <Ceremony
      phase="idle"
      stepKey="waiting"
      eyebrow={eyebrow}
      hero={hero}
      title="正在等待終端機…"
      lead={
        pending.status === "error" && pending.unreachable
          ? "HsuLab Connect 暫時無法連線。我們會自動重試。"
          : "終端機會顯示 6 個字，下一步在這裡比對。"
      }
      action={
        pending.status === "error" ? { label: "再試一次", onClick: reloadPending } : undefined
      }
      quiet={[{ label: "關閉", onClick: onBack }]}
      exit={onBack}
    />
  );
}
