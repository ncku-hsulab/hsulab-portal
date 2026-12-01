import { useEffect, useState, type ReactNode } from "react";
import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { DataState } from "@/components/page-layout";
import { useResource } from "@/hooks/use-resource";
import { getDeviceChain, getDeviceLinkRequest, linkPendingDevice } from "../api/client";
import type { DeviceChain, DeviceLinkRequest } from "../api/types";
import { inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { Ceremony, CeremonyRoute, FlowHero, type StagePhase } from "../lib/ceremony-stage";
import { SignStage } from "../signing/sign-stage";
import { AddPasskeyStep, linkablePasskey, rootCandidate, signingPasskeys } from "./chain-bootstrap";
import { Terminal, Words } from "../lib/ui";
import { chainPasskeys, portalChainPasskeys } from "../signing/ceremony";
import type { Review } from "../signing/describe";
import { openDeviceLinkDraft, ownerChain, signingInput } from "../signing/document";
import { keyWords } from "../signing/fingerprint";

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
    sentence: [{ text: `把「${label}」加入你的簽名裝置。` }],
    rows: [
      { label: "電腦", value: label },
      {
        label: "位置",
        value: emptyChain ? "第一台電腦，同時以這把 Passkey 建立簽名鏈" : `第 ${position + 1} 把`,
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
 * page. Compare the six words, then one Touch ID signs the device link Connect drafted. On an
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
    { refreshMs: 15_000 },
  );
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal));
  const [passkeys, reloadPasskeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const eyebrow = `簽名裝置${normalized ? ` · 代碼 ${normalized}` : ""}`;
  const label = request.status === "ready" ? request.value.label : "這台電腦";
  const hero = (phase: StagePhase = "idle") => (
    <FlowHero
      from={{ kind: "computer", label }}
      to={{ kind: "chain", label: "你的簽名鏈" }}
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
      "代碼可能打錯，或屬於其他帳號。請在電腦上重新執行下面的指令，並用它開啟的網址。",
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
    return ending(`「${value.label}」已加入你的簽名裝置`, "電腦上的 hsulab 會自動繼續。", "good");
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
  const root = emptyChain ? rootCandidate(passkeys ?? []) : undefined;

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
          line: "若不是你剛在電腦上執行的，可能有人在嘗試冒用你的帳號：請更改入口密碼，並查看簽名裝置。",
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
  // An empty chain and no Passkey that can sign: add one here, then this page goes on.
  if (emptyChain && passkeys !== null && !root)
    return (
      <AddPasskeyStep
        stepKey="passkey"
        eyebrow={eyebrow}
        hero={hero()}
        purpose={`把「${request.label}」加入簽名裝置`}
        unsupported={passkeys.length}
        onAdded={onPasskeyAdded}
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
  const title = `比對「${request.label}」終端機上的 6 個字`;

  // The chain has keys but none of them is a Passkey: the browser cannot sign; the computer can.
  if (!draft || (!emptyChain && !chainHasPasskey))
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
            : "你的簽名裝置裡沒有 Passkey，網頁無法簽署。在已加入的電腦上執行下面的指令，六個字一樣再輸入 y 並按 Enter。"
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
      stepKey="compare"
      eyebrow={`${eyebrow} · ${inTime(request.expiresAt, now)}失效`}
      machine={request.label}
      hero={hero}
      title={title}
      lead={
        emptyChain && root
          ? `一樣才核准。這台電腦和 Passkey「${linkablePasskey(root).label}」會一起成為你的簽名裝置。`
          : "執行 hsulab device link 的電腦會顯示同樣的字。一樣才核准。"
      }
      actionLabel="核准並加入簽名裝置"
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
