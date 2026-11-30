import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { DataState, Notice } from "@/components/page-layout";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { getDeviceChain, getDeviceLinkRequest, linkPendingDevice } from "../api/client";
import type { DeviceChain, DeviceLinkRequest } from "../api/types";
import { ConnectUnavailable } from "../connect-gate";
import { inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { CeremonyScreen, ceremonyPrimary, ResultMark } from "../lib/ceremony";
import { Facts, Terminal, Words } from "../lib/ui";
import { chainPasskeys, portalChainPasskeys } from "../signing/ceremony";
import type { Review } from "../signing/describe";
import { openDeviceLinkDraft, ownerChain, signingInput } from "../signing/document";
import { keyWords } from "../signing/fingerprint";
import { SigningSheet } from "../signing/signing-sheet";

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
export function DeviceLinkPage({ code, onBack }: { code: string; onBack: () => void }) {
  const normalized = normalizeLinkCode(code);
  const [request, reload] = useConnect(
    ["device-link", normalized],
    (signal) => getDeviceLinkRequest(normalized, signal),
    { refreshMs: 15_000 },
  );
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal));
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const eyebrow = `簽名裝置${normalized ? ` · 代碼 ${normalized}` : ""}`;
  const close = { label: "關閉", onExit: onBack };
  const done = (
    <Button className={ceremonyPrimary} onClick={onBack}>
      完成
    </Button>
  );

  if (request.status === "error" && request.unreachable)
    return (
      <CeremonyScreen eyebrow={eyebrow} title="加入這台電腦" exit={close}>
        <ConnectUnavailable onRetry={reload} />
      </CeremonyScreen>
    );
  if (request.status === "error" && request.httpStatus === 404)
    return (
      <CeremonyScreen
        eyebrow={eyebrow}
        title="找不到這個代碼"
        lead="代碼可能打錯，或屬於其他帳號。請在電腦上重新執行下面的指令，並用它開啟的網址。"
        actions={done}
      >
        <Terminal lines={["hsulab device link"]} copy="hsulab device link" />
      </CeremonyScreen>
    );
  if (request.status !== "ready" || chain.status !== "ready")
    return (
      <CeremonyScreen eyebrow={eyebrow} title="加入這台電腦" exit={close}>
        <DataState
          status={request.status === "error" || chain.status === "error" ? "error" : "loading"}
          message={
            request.status === "error"
              ? request.message
              : chain.status === "error"
                ? chain.message
                : undefined
          }
          onRetry={reload}
        />
      </CeremonyScreen>
    );

  const value = request.value;
  const state = linkState(value, now);
  if (state === "linked")
    return (
      <CeremonyScreen
        eyebrow={eyebrow}
        motionKey="linked"
        title={
          <>
            <ResultMark />
            <span className="block">「{value.label}」已加入你的簽名裝置</span>
          </>
        }
        lead={`${
          value.linkedAt
            ? `${new Date(value.linkedAt).toLocaleString("zh-TW", { hour12: false })}。`
            : ""
        }電腦上的 hsulab 會自動繼續。`}
        actions={done}
      />
    );
  if (state === "expired")
    return (
      <CeremonyScreen
        eyebrow={eyebrow}
        title="這個代碼已過期"
        lead="代碼只能在 10 分鐘內使用一次。請在電腦上重新執行，取得新的代碼。"
        actions={done}
      >
        <Terminal lines={["hsulab device link"]} copy="hsulab device link" />
      </CeremonyScreen>
    );
  return (
    <Pending
      eyebrow={eyebrow}
      request={value}
      chain={chain.value}
      passkeys={passkeys.status === "ready" ? passkeys.value : null}
      now={now}
      onLinked={reload}
      onBack={onBack}
    />
  );
}

function Pending({
  eyebrow,
  request,
  chain,
  passkeys,
  now,
  onLinked,
  onBack,
}: {
  eyebrow: string;
  onBack: () => void;
  request: DeviceLinkRequest;
  chain: DeviceChain;
  passkeys: Passkey[] | null;
  now: number;
  onLinked: () => void;
}) {
  const [words, setWords] = useState<string[] | null>(null);
  const [compared, setCompared] = useState<"no" | "same" | "different">("no");
  const [signing, setSigning] = useState(false);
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

  const done = (
    <Button className={ceremonyPrimary} onClick={onBack}>
      完成
    </Button>
  );
  if (compared === "different")
    return (
      <CeremonyScreen
        eyebrow={eyebrow}
        motionKey="different"
        title="已取消，沒有加入任何裝置"
        lead="若不是你剛在電腦上執行的，可能有人在嘗試冒用你的帳號：請更改入口密碼，並查看簽名裝置。"
        actions={done}
      />
    );
  if (words !== null && !agree)
    return (
      <CeremonyScreen
        eyebrow={eyebrow}
        title="指紋不一致，已停止"
        lead="HsuLab Connect 回報的指紋和這裡算出的不一致。沒有任何變更，請通知管理員。"
        actions={done}
      />
    );

  const blocked = !draft
    ? "HsuLab Connect 沒有提供這個請求的簽署內容，請重新整理。"
    : emptyChain && passkeys !== null && passkeys.length === 0
      ? "你的帳號還沒有 Passkey，無法在網頁上加入。請先在 帳號安全 › Passkey 新增一把。"
      : null;

  return (
    <CeremonyScreen
      eyebrow={eyebrow}
      title="比對終端機上的 6 個字"
      lead={`執行 hsulab device link 的「${request.label}」會顯示同樣的字，一個一個對過再繼續。`}
      exit={{ label: "不一樣，取消", onExit: () => setCompared("different") }}
      actions={
        <Button
          className={ceremonyPrimary}
          disabled={!agree || Boolean(blocked) || (!emptyChain && !chainHasPasskey)}
          onClick={() => {
            setCompared("same");
            setSigning(true);
          }}
        >
          <Check aria-hidden />
          一樣，繼續
        </Button>
      }
    >
      {words ? (
        <Words words={words} label="這台電腦的金鑰指紋" />
      ) : (
        <DataState status="loading" rows={1} onRetry={() => undefined} />
      )}
      <Facts
        items={[
          { label: "電腦", value: request.label },
          { label: "失效", value: `${inTime(request.expiresAt, now)}` },
        ]}
      />
      {blocked && <Notice tone="warning">{blocked}</Notice>}
      {!blocked && !emptyChain && !chainHasPasskey && (
        <div className="grid gap-3">
          <Notice tone="info">
            你的簽名裝置裡沒有 Passkey，網頁無法簽署。改在已加入的電腦上核准：
          </Notice>
          <Terminal
            lines={[`hsulab device approve ${request.code}`]}
            copy={`hsulab device approve ${request.code}`}
          />
        </div>
      )}
      {draft && (
        <SigningSheet
          open={signing}
          onOpenChange={setSigning}
          title={`加入 ${request.label}`}
          machine={request.label}
          signLabel="用 Passkey 簽署並加入"
          showResult={false}
          prepare={() => async () => {
            const links = chain.keys.flatMap((key) => key.links as { payload: string }[]);
            const head = emptyChain ? null : (await ownerChain(chain.userId, links)).head;
            const link = await openDeviceLinkDraft(draft, {
              userId: chain.userId,
              publicKey: request.publicKey,
              head,
            });
            const [input, signers] = await Promise.all([
              signingInput(link),
              // An empty chain is rooted by whichever Portal passkey signs (implicit root).
              emptyChain ? portalChainPasskeys(passkeys ?? []) : chainPasskeys(chain.keys),
            ]);
            return {
              input,
              chain: signers,
              review: describeDeviceLink(request.label, emptyChain, draft.chainSeq),
            };
          }}
          submit={async (envelope) => {
            // Connect takes the link only byte for byte as drafted (`request_used` if raced).
            const root = emptyChain
              ? (await portalChainPasskeys(passkeys ?? [])).find(
                  (passkey) => passkey.keyId === envelope.signatures[0]?.keyId,
                )
              : undefined;
            await linkPendingDevice(
              request.code,
              { payload: envelope.payload, signatures: envelope.signatures },
              root && { credentialId: root.credentialId!, publicKey: root.publicKey },
            );
          }}
          onDone={() => {
            void refresh();
            onLinked();
          }}
        />
      )}
    </CeremonyScreen>
  );
}
