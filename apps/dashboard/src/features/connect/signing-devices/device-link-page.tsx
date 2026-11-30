import { Check } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { DataState, Notice } from "@/components/page-layout";
import { SubHeader } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { getDeviceChain, getDeviceLinkRequest, linkPendingDevice } from "../api/client";
import type { DeviceChain, DeviceLinkRequest } from "../api/types";
import { ConnectUnavailable } from "../connect-gate";
import { inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { Facts, Quiet, Terminal, Words } from "../lib/ui";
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
  const header = (
    <SubHeader
      title="加入這台電腦"
      back="簽名裝置"
      onBack={onBack}
      description={normalized ? `代碼 ${normalized}` : undefined}
    />
  );

  if (request.status === "error" && request.unreachable)
    return (
      <>
        {header}
        <ConnectUnavailable onRetry={reload} />
      </>
    );
  if (request.status === "error" && request.httpStatus === 404)
    return (
      <>
        {header}
        <Quiet title="找不到這個代碼">
          代碼可能打錯，或屬於其他帳號。請在電腦上重新執行下面的指令，並用它開啟的網址。
        </Quiet>
        <Terminal lines={["hsulab device link"]} copy="hsulab device link" />
      </>
    );
  if (request.status !== "ready" || chain.status !== "ready")
    return (
      <>
        {header}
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
      </>
    );

  const value = request.value;
  const state = linkState(value, now);
  return (
    <>
      {header}
      {state === "linked" ? (
        <Linked request={value} onBack={onBack} />
      ) : state === "expired" ? (
        <>
          <Quiet title="這個代碼已過期">
            代碼只能在 10 分鐘內使用一次。請在電腦上重新執行，取得新的代碼。
          </Quiet>
          <Terminal lines={["hsulab device link"]} copy="hsulab device link" />
        </>
      ) : (
        <Pending
          request={value}
          chain={chain.value}
          passkeys={passkeys.status === "ready" ? passkeys.value : null}
          now={now}
          onLinked={reload}
        />
      )}
    </>
  );
}

function Linked({ request, onBack }: { request: DeviceLinkRequest; onBack: () => void }) {
  return (
    <div className="grid gap-6">
      <Notice tone="success">
        「{request.label}」已加入你的簽名裝置
        {request.linkedAt
          ? `（${new Date(request.linkedAt).toLocaleString("zh-TW", { hour12: false })}）`
          : ""}
        。電腦上的 hsulab 會自動繼續，可以關閉這一頁。
      </Notice>
      <Button variant="ghost" className="h-11 justify-self-start rounded-full" onClick={onBack}>
        查看簽名裝置
      </Button>
    </div>
  );
}

function Pending({
  request,
  chain,
  passkeys,
  now,
  onLinked,
}: {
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

  if (compared === "different")
    return (
      <Notice tone="warning">
        已取消，沒有加入任何裝置。若不是你剛在電腦上執行的，可能有人在嘗試冒用你的帳號：請更改入口密碼，並查看簽名裝置。
      </Notice>
    );
  if (words !== null && !agree)
    return (
      <Notice tone="error">
        HsuLab Connect 回報的指紋和這裡算出的不一致，已停止。沒有任何變更，請通知管理員。
      </Notice>
    );

  const blocked = !draft
    ? "HsuLab Connect 沒有提供這個請求的簽署內容，請重新整理。"
    : emptyChain && passkeys !== null && passkeys.length === 0
      ? "你的帳號還沒有 Passkey，無法在網頁上加入。請先在 帳號安全 › Passkey 新增一把。"
      : null;

  return (
    <div className="grid gap-8">
      <Facts
        items={[
          { label: "電腦", value: request.label },
          { label: "失效", value: `${inTime(request.expiresAt, now)}` },
        ]}
      />
      <section aria-labelledby="link-words" className="grid gap-4">
        <h2 id="link-words" className="text-[15px] font-semibold">
          比對終端機上的 6 個字
        </h2>
        <p className="-mt-2 text-[13.5px] text-pretty text-muted-foreground">
          執行 hsulab device link 的終端機會顯示同樣的字，一個一個對過再繼續。
        </p>
        {words ? (
          <Words words={words} label="這台電腦的金鑰指紋" />
        ) : (
          <DataState status="loading" rows={1} onRetry={() => undefined} />
        )}
      </section>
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
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button
          variant="ghost"
          className="h-11 rounded-full"
          onClick={() => setCompared("different")}
        >
          不一樣，取消
        </Button>
        <Button
          className="h-11 min-w-36 rounded-full"
          disabled={!agree || Boolean(blocked) || (!emptyChain && !chainHasPasskey)}
          onClick={() => {
            setCompared("same");
            setSigning(true);
          }}
        >
          <Check aria-hidden />
          一樣，繼續
        </Button>
      </div>
      {draft && (
        <SigningSheet
          open={signing}
          onOpenChange={setSigning}
          title={`加入 ${request.label}`}
          machine={request.label}
          signLabel="用 Passkey 簽署並加入"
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
            toast.success(`已加入 ${request.label}`);
            void refresh();
            onLinked();
          }}
        />
      )}
    </div>
  );
}
