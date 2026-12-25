import { Globe, Laptop, PenLine, Plus, RotateCcw, Trash2 } from "lucide-react";
import { PageState, useDelayedPending } from "@ncku-hsulab/ui/loading";
import { RowSkeleton } from "@ncku-hsulab/ui/skeleton";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { toast } from "sonner";
import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import { ActionRow, RowButton, Section, ToggleRow, ValueRow } from "@ncku-hsulab/ui/list";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { useNavigate } from "@ncku-hsulab/ui/navigation/link";
import {
  addDeviceKey,
  createPendingPasskeyLink,
  getDeviceChain,
  listMachines,
  listRequests,
  getKeyGrants,
  getPasskeyLinkDraft,
  getRevokePreview,
  resetChain,
  revokeSessionKey,
} from "../api/client";
import type { AccessRequest, DeviceChain, DeviceKey, Machine } from "../api/types";
import { useConnectAvailability } from "../lib/availability";
import { grantWordsFor, left } from "../lib/format";
import { useConnect, useConnectRefresh, type ConnectResource } from "../lib/query";
import { reachesMachine } from "../machines/relation";
import { Terminal } from "../lib/ui";
import { forgetSessionKey } from "../session/binding";
import { chainPasskeys, portalChainPasskeys } from "../signing/ceremony";
import {
  ANOTHER_PASSKEY_FIRST,
  commitRevocation,
  isStaleRevocation,
  signRevocationDocuments,
  useRevocationPrep,
} from "../signing/revocation";
import type { Review } from "../signing/describe";
import { chainRootDocument, LINK_TYPE, openSignable, signingInput } from "../signing/document";
import { SignStage } from "../signing/sign-stage";
import { SigningSheet } from "../signing/signing-sheet";
import { ReconfirmList, reconfirmWords } from "./reconfirm-list";
import {
  markRetired,
  RestartSigningStep,
  retiredRefusal,
  rootCandidate,
  useRetiredPasskeys,
} from "./chain-bootstrap";
import { joinChain, type JoinResult } from "./join-chain";
import { linkablePasskey, passkeyCanSign } from "./linkable-passkey";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { DocLink } from "@/features/docs/doc-link";
import { CeremonyOverlay, Ceremony, type StagePhase } from "@ncku-hsulab/ui/full-screen";
import { FlowHero } from "@/features/connect/lib/ceremony-hero";

/*
 * Signing lives with what signs (user decision, 2026-12-04): a Passkey's 簽署 row on its own page,
 * browsers and computers under 登入裝置, and 重設 at the end of the Passkey list. The chain behind
 * them is never named; there is no 簽名裝置 page.
 */

/**
 * The person's signer chain, read once HsuLab Connect answers. `settled`: the answer is in (the
 * chain, or Connect is unreachable), so a page can show signing with everything else instead of
 * a placeholder that changes a moment later.
 */
export function useSigningChain() {
  const availability = useConnectAvailability();
  const up = availability === "up";
  const [chain, reload] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    enabled: up,
  });
  const settled = availability === "down" || (up && chain.status !== "loading");
  return { up, chain, reload, settled };
}

/**
 * Whether signing is on (`chain`) or should be (`missing`: off, though the person has used
 * Connect): owns or has been shared a machine,
 * or has sent or received an access request. Null for people who never used Connect, and while
 * any of the reads is loading or has failed. Pure, for tests.
 */
export function signingState(
  chain: ConnectResource<DeviceChain>,
  machines: ConnectResource<{ items: Machine[] }>,
  incoming: ConnectResource<AccessRequest[]>,
  outgoing: ConnectResource<AccessRequest[]>,
): "chain" | "missing" | null {
  if (chain.status !== "ready") return null;
  if (chain.value.keys.some((key) => !key.revokedAt && key.kind !== "MACHINE")) return "chain";
  if (machines.status !== "ready" || incoming.status !== "ready" || outgoing.status !== "ready")
    return null;
  const usedConnect =
    machines.value.items.some(reachesMachine) ||
    incoming.value.length > 0 ||
    outgoing.value.length > 0;
  return usedConnect ? "missing" : null;
}

/** The reads behind `signingState`; nothing is read until Connect has answered its probe. */
function useSigningReads() {
  // Not even the token exchange until Connect has answered the app's one probe.
  const up = useConnectAvailability() === "up";
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    enabled: up,
  });
  // The Connect-use reads are needed only when there is no chain yet.
  const enabled =
    up &&
    chain.status === "ready" &&
    !chain.value.keys.some((key) => !key.revokedAt && key.kind !== "MACHINE");
  const [machines] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal), {
    enabled,
  });
  const [incoming] = useConnect(
    ["requests", "incoming"],
    (signal) => listRequests("incoming", signal),
    { enabled },
  );
  const [outgoing] = useConnect(
    ["requests", "outgoing"],
    (signal) => listRequests("outgoing", signal),
    { enabled },
  );
  return [chain, machines, incoming, outgoing] as const;
}

/** For 帳號安全 › 概覽: whether a chain exists, is missing, or does not apply (null). */
export function useSigningState(): "chain" | "missing" | null {
  return signingState(...useSigningReads());
}

/** Keys that can sign now: everything active but machine keys. Pure, for tests. */
export const activeSigners = (chain: Pick<DeviceChain, "keys">) =>
  chain.keys.filter((key) => !key.revokedAt && key.kind !== "MACHINE");

/** This Passkey's active place in the chain, if it has one. Pure, for tests. */
export const signerFor = (chain: Pick<DeviceChain, "keys">, credentialId: string) =>
  activeSigners(chain).find((key) => key.kind === "PASSKEY" && key.credentialId === credentialId);

/**
 * Passkeys in the chain that Portal no longer has: they sign nothing new, but what they signed stands until
 * they are stopped (PROTOCOL.md 12.35, rule 5). Pure, for tests.
 */
export const leftoverPasskeys = (chain: Pick<DeviceChain, "keys">, passkeys: readonly Passkey[]) =>
  activeSigners(chain).filter(
    (key) =>
      key.kind === "PASSKEY" &&
      !passkeys.some((passkey) => passkey.credentialId === key.credentialId),
  );

/**
 * Whether no Passkey is left to confirm the removal of these keys: a key never revokes itself
 * (hsulab-connect key-revocation/1), and a removed Passkey confirms nothing. Not a dead end: the person adds
 * another Passkey first. Pure, for tests.
 */
export function needsAnotherPasskey(
  chain: Pick<DeviceChain, "keys">,
  passkeys: readonly Passkey[],
  removing: string[],
) {
  const leftover = leftoverPasskeys(chain, passkeys);
  return !activeSigners(chain).some(
    (key) => key.kind === "PASSKEY" && !removing.includes(key.id) && !leftover.includes(key),
  );
}

/** 停止簽署 is permanent (2026-12-06): said before a Passkey stops signing or is revoked. */
export const PASSKEY_STOP_WARNING =
  "停止後，這把 Passkey 永遠不能再簽署。其他 Passkey 仍可開啟簽署。";

type StopWords = Pick<
  ComponentProps<typeof RemoveSignerSheet>,
  "title" | "submitLabel" | "warning" | "doneTitle"
>;

/** 停止 for a Passkey: the sheet, or `onNeedsAnother` when no other Passkey could confirm it. */
function useStopSigning(
  passkeys: readonly Passkey[],
  onNeedsAnother: () => void,
  words: (label: string) => StopWords,
) {
  const [stopping, setStopping] = useState<{ key: DeviceKey; chain: DeviceChain } | null>(null);
  const refresh = useConnectRefresh();
  const stop = (key: DeviceKey, chain: DeviceChain) =>
    needsAnotherPasskey(chain, passkeys, [key.id]) ? onNeedsAnother() : setStopping({ key, chain });
  const sheet = stopping && (
    <RemoveSignerSheet
      deviceKey={stopping.key}
      chain={stopping.chain}
      {...words(stopping.key.label)}
      onClose={() => setStopping(null)}
      onRemoved={() => {
        setStopping(null);
        void refresh();
      }}
    />
  );
  return { stop, sheet };
}

/** 帳號安全 › Passkey › 詳細: whether this Passkey signs, and turning it on or off. */
export function PasskeySigningGroup({
  passkey,
  passkeys,
  autoOpen = false,
  onAutoOpened,
  onAddPasskey,
  onNeedsAnother,
}: {
  passkey: Passkey;
  /** All of the person's Passkeys. */
  passkeys: readonly Passkey[];
  /** Asked for on the page before: turning signing on starts by itself. */
  autoOpen?: boolean;
  onAutoOpened?: () => void;
  /** 新增 Passkey 來簽署, for a Passkey that stopped signing for good. */
  onAddPasskey?: () => void;
  /** 停止簽署 on the only signing Passkey: another one has to confirm it. */
  onNeedsAnother: () => void;
}) {
  const { chain, settled } = useSigningChain();
  const retired = useRetiredPasskeys([passkey], chain.status === "ready" ? chain.value : null);
  const stopped = retired.has(passkey.credentialId);
  // It could not simply join the chain: why, for TurnOnSigning.
  const [opening, setOpening] = useState<Exclude<JoinResult, "joined"> | null>(null);
  const [joining, setJoining] = useState(false);
  const started = useRef(false);
  const reauth = useReauth();
  const { stop, sheet } = useStopSigning(passkeys, onNeedsAnother, (label) => ({
    title: `停止「${label}」簽署`,
    submitLabel: "停止簽署",
    warning: PASSKEY_STOP_WARNING,
  }));
  const refresh = useConnectRefresh();
  const canSign = passkeyCanSign(passkey);
  const ready = chain.status === "ready";
  const key = ready ? signerFor(chain.value, passkey.credentialId) : undefined;

  async function turnOn() {
    setJoining(true);
    try {
      const result = await reauth(() => joinChain(passkey));
      if (result !== "joined") return setOpening(result);
      toast.success("已開啟簽署");
      await refresh();
    } catch (failure) {
      if (failure instanceof ReauthCancelled) return;
      if (retiredRefusal(failure)) markRetired(passkey.credentialId);
      toast.error(errorMessage(failure, "暫時無法開啟簽署。"));
    } finally {
      setJoining(false);
    }
  }

  const openNow = autoOpen && ready && canSign && !key && !stopped;
  useEffect(() => {
    if (!openNow) started.current = false;
    if (!openNow || started.current) return;
    started.current = true;
    onAutoOpened?.();
    void turnOn();
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- once, when the page is ready for it
  }, [openNow]);

  return (
    <>
      <Section
        caption="簽署"
        info={
          canSign
            ? "開啟後，這把 Passkey 能為 HsuLab Connect 的機器簽署設定與分享。"
            : "簽署需要 ES256 或 EdDSA 的 Passkey。"
        }
        footer={
          !canSign
            ? "這把 Passkey 只能用來登入。"
            : key
              ? `${formatShortDate(key.createdAt)} 開啟`
              : stopped
                ? "要簽署，請新增另一把 Passkey。"
                : undefined
        }
      >
        {!canSign ? (
          <ValueRow icon={PenLine} label="為機器簽署" value="不支援" tone="muted" />
        ) : !settled ? (
          // Still asking Connect: a placeholder row, never a guess (未知, …) that flips later.
          <RowSkeleton leading="icon" />
        ) : chain.status !== "ready" ? (
          <ValueRow icon={PenLine} label="為機器簽署" value="暫時無法讀取" tone="muted" />
        ) : key ? (
          <>
            <ValueRow icon={PenLine} label="為機器簽署" value="已開啟" />
            <ActionRow
              icon={Trash2}
              label="停止簽署"
              destructive
              onClick={() => stop(key, chain.value)}
            />
          </>
        ) : stopped ? (
          <>
            <ValueRow
              icon={PenLine}
              label="為機器簽署"
              value="已停止簽署"
              tone="muted"
              info={
                <>
                  停止簽署是永久的。{" "}
                  <DocLink topic="connect-signing" section="stop" variant="info" />
                </>
              }
            />
            {onAddPasskey && (
              <ActionRow icon={Plus} label="新增 Passkey 來簽署" onClick={onAddPasskey} />
            )}
          </>
        ) : (
          <ActionRow
            icon={PenLine}
            label={joining ? "開啟中…" : "開啟簽署"}
            busy={joining}
            onClick={() => void turnOn()}
          />
        )}
      </Section>
      {opening && ready && (
        <TurnOnSigning
          passkey={passkey}
          passkeys={passkeys}
          chain={chain.value}
          restart={opening === "restart"}
          onClose={() => setOpening(null)}
          onDone={() => {
            setOpening(null);
            void refresh();
          }}
        />
      )}
      {sheet}
    </>
  );
}

/**
 * 開啟簽署 for one Passkey when Portal cannot add it (join-chain.ts), by the chain it joins: none yet (it
 * starts one), one that nothing can join or with no signer left (it starts over: a reset), a Passkey
 * in it (that one approves), or only computers (a computer approves with `hsulab device approve`).
 */
function TurnOnSigning({
  passkey,
  passkeys,
  chain,
  restart,
  onClose,
  onDone,
}: {
  passkey: Passkey;
  passkeys: readonly Passkey[];
  chain: DeviceChain;
  restart: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const navigate = useNavigate();
  const linkable = linkablePasskey(passkey);
  const leftover = leftoverPasskeys(chain, passkeys);
  const signers = activeSigners(chain).filter((key) => !leftover.includes(key));
  const hasPasskey = signers.some((key) => key.kind === "PASSKEY");
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");

  if (restart || signers.length === 0)
    return (
      <CeremonyOverlay open busy={false} onCancel={onClose}>
        <RestartSigningStep
          passkey={passkey}
          first={chain.keys.length === 0}
          replace={restart || leftover.length > 0}
          purpose="為 HsuLab Connect 的機器簽署"
          onDone={onDone}
          onCancel={onClose}
        />
      </CeremonyOverlay>
    );

  if (hasPasskey)
    return (
      <SigningSheet
        open
        onOpenChange={(open) => !open && onClose()}
        title="開啟簽署"
        machine="你的帳號"
        signLabel="簽署並開啟"
        doneTitle="已開啟簽署"
        link="開啟"
        hero={{
          from: { kind: "passkey", label: "已開啟的 Passkey" },
          to: { kind: "passkey", label: linkable.label },
        }}
        prepare={() => async () => {
          const [draft, current] = await Promise.all([
            getPasskeyLinkDraft(linkable),
            getDeviceChain(),
          ]);
          const document = await openSignable(draft, LINK_TYPE);
          const [input, chainKeys] = await Promise.all([
            signingInput(document),
            chainPasskeys(current.keys),
          ]);
          return {
            input,
            chain: chainKeys,
            review: {
              sentence: [{ text: `讓「${linkable.label}」也能簽署` }],
              note: "開啟後，它也能開放你的機器給別人。",
              rows: [],
              also: [],
              risks: [],
              from: 0,
              to: 0,
            },
          };
        }}
        submit={async (envelope) => {
          await addDeviceKey(linkable, envelope);
        }}
        onDone={onDone}
      />
    );

  // Only computers sign: one of them approves this Passkey.
  return (
    <CeremonyOverlay open busy={asking} onCancel={onClose}>
      <Ceremony
        phase="idle"
        stepKey="computer"
        hero={
          <FlowHero
            from={{ kind: "computer", label: signers[0]?.label ?? "你的電腦" }}
            to={{ kind: "passkey", label: linkable.label }}
            link="核准"
            phase="idle"
          />
        }
        title="用電腦核准"
        lead="能簽署的只有電腦。取得代碼後，在其中一台執行顯示的指令。"
        notice={error && <Notice tone="error">{error}</Notice>}
        action={{
          label: asking ? "請稍候…" : "取得代碼",
          disabled: asking,
          onClick: () => {
            setAsking(true);
            setError("");
            createPendingPasskeyLink(linkable)
              .then((created) => {
                onClose();
                navigate(`/security/devices/link/${created.code}`);
              })
              .catch((failure: unknown) => setError(errorMessage(failure, "暫時無法建立代碼。")))
              .finally(() => setAsking(false));
          },
        }}
        exit={asking ? undefined : onClose}
        closeLabel="取消"
      />
    </CeremonyOverlay>
  );
}

/** 帳號安全 › 登入裝置: the browsers and computers that can sign. */
export function SignerGroups() {
  const { up, chain } = useSigningChain();
  const [removing, setRemoving] = useState<DeviceKey | null>(null);
  const refresh = useConnectRefresh();
  if (!up || chain.status !== "ready") return null;
  const computers = activeSigners(chain.value).filter((key) => key.kind === "CLI");
  const browsers = chain.value.sessionKeys;
  return (
    <>
      {browsers.length > 0 && (
        <Section
          caption="瀏覽器簽署"
          info="用 Passkey 登入的瀏覽器在登入期間可以簽署，每次都會通知你。授予 SSH 或管理權限限登入後 10 分鐘內。登出或停止後失效。"
        >
          {browsers.map((key) => (
            <ValueRow
              key={key.id}
              icon={Globe}
              label={key.label}
              detail={[
                key.current ? "這個瀏覽器" : null,
                key.lastUsedAt
                  ? `上次簽署 ${formatShortDate(key.lastUsedAt)}`
                  : `${formatShortDate(key.issuedAt)} 登入`,
                `到 ${formatShortDate(key.expiresAt)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
              trailing={
                <RowButton
                  destructive
                  label={`停止 ${key.label} 簽署`}
                  onClick={() =>
                    void revokeSessionKey(key.id)
                      .then(async () => {
                        // This browser's own key: the next sign-in makes a new one.
                        if (key.current) await forgetSessionKey();
                        toast.success(`${key.label} 不能再簽署`);
                        void refresh();
                      })
                      .catch((failure: unknown) =>
                        toast.error(errorMessage(failure, "暫時無法停止。")),
                      )
                  }
                >
                  停止
                </RowButton>
              }
            />
          ))}
        </Section>
      )}
      {computers.length > 0 && (
        <Section
          caption="電腦"
          info="執行 hsulab auth login 並核准加入的電腦。它們能為機器簽署，也能核准新的電腦。"
        >
          {computers.map((key) => (
            <ValueRow
              key={key.id}
              icon={Laptop}
              label={key.label}
              detail={`${formatShortDate(key.createdAt)} 加入`}
              trailing={
                <RowButton destructive label={`移除 ${key.label}`} onClick={() => setRemoving(key)}>
                  移除
                </RowButton>
              }
            />
          ))}
        </Section>
      )}
      {removing && (
        <RemoveSignerSheet
          deviceKey={removing}
          chain={chain.value}
          title={`移除「${removing.label}」`}
          submitLabel="移除"
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            setRemoving(null);
            void refresh();
          }}
        />
      )}
    </>
  );
}

/** 帳號安全 › Passkey: the removed Passkeys whose signatures still stand, each with 停止. */
export function LeftoverPasskeysGroup({
  passkeys,
  onNeedsAnother,
}: {
  passkeys: Passkey[];
  onNeedsAnother: () => void;
}) {
  const { up, chain } = useSigningChain();
  const { stop, sheet } = useStopSigning(passkeys, onNeedsAnother, (label) => ({
    title: `停止「${label}」的連線`,
    submitLabel: "停止連線",
    warning: "停止後無法復原。",
    doneTitle: `「${label}」簽過的連線已停止`,
  }));
  if (!up || chain.status !== "ready") return null;
  const left = leftoverPasskeys(chain.value, passkeys);
  if (left.length === 0) return null;
  return (
    <>
      <Section
        caption="已撤銷，機器仍會連線"
        footer="變更要用另一把 Passkey，和其他成員共用的連線要重新簽署。遺失或被盜時，請按「停止」。"
      >
        {left.map((key) => (
          <ValueRow
            key={key.id}
            icon={PenLine}
            label={key.label}
            detail={`${formatShortDate(key.createdAt)} 開啟`}
            trailing={
              <RowButton
                destructive
                label={`停止 ${key.label} 的連線`}
                onClick={() => stop(key, chain.value)}
              >
                停止
              </RowButton>
            }
          />
        ))}
      </Section>
      {sheet}
    </>
  );
}

/** 帳號安全 › Passkey, last group: 重設簽署, the way out when no Passkey can be turned on. */
export function ResetSigningGroup({ passkeys }: { passkeys: Passkey[] }) {
  const { up, chain } = useSigningChain();
  const retired = useRetiredPasskeys(passkeys, chain.status === "ready" ? chain.value : null);
  const [resetting, setResetting] = useState(false);
  const refresh = useConnectRefresh();
  if (!up || chain.status !== "ready" || chain.value.keys.length === 0) return null;
  const signers = activeSigners(chain.value);
  const machines = chain.value.keys.filter((key) => !key.revokedAt && key.kind === "MACHINE");
  // A Passkey that signs now is carried into the new start; one that stopped signing never is.
  const root =
    passkeys.find((item) => passkeyCanSign(item) && signerFor(chain.value, item.credentialId)) ??
    rootCandidate(passkeys, retired);
  return (
    <>
      <Section label="重設簽署" footer="Passkey 無法開啟簽署時才使用。">
        <ActionRow
          icon={RotateCcw}
          label="重設簽署"
          destructive
          onClick={() => setResetting(true)}
        />
      </Section>
      {resetting && (
        <ResetCeremony
          userId={chain.value.userId}
          passkey={root}
          onClose={() => setResetting(false)}
          onReset={() => void refresh()}
          removed={[
            signers.length
              ? `目前能簽署的 ${signers.length} 個裝置${machines.length ? `與 ${machines.length} 個機器金鑰` : ""}`
              : "先前的簽署裝置",
            "它們簽署或綁定的存取，分享給你的需要重新核准",
          ]}
          kept={[
            "你的入口帳號、Passkey 與登入方式",
            "你的機器：在每台機器上執行 hsulab connect machine reset-lock，換成新的簽署者",
          ]}
        />
      )}
    </>
  );
}

/** The review of a signing root: one Passkey, first to sign. */
export function describeChainRoot(): Review {
  return {
    sentence: [{ text: "開啟簽署" }],
    note: "之後加入電腦或新裝置時，用這把 Passkey 核准。",
    rows: [],
    also: [],
    risks: [],
    from: 0,
    to: 0,
  };
}

/**
 * 重設簽署 as a ceremony: what goes and what stays, then one step that resets. With a Passkey
 * that can sign, that step is the Passkey itself: it signs the new root, and its fresh signature
 * is the recent check. Without one, the reset runs on a computer with `hsulab device reset`.
 */
function ResetCeremony({
  userId,
  passkey,
  onClose,
  onReset,
  removed,
  kept,
}: {
  userId: string;
  passkey: Passkey | undefined;
  onClose: () => void;
  onReset: () => void;
  removed: string[];
  kept: string[];
}) {
  const [stage, setStage] = useState<"review" | "sign" | "terminal">("review");
  const [busy, setBusy] = useState(false);
  const exitRef = useRef<() => void>(onClose);
  const hero = (phase: StagePhase = "idle") => (
    <FlowHero
      from={{ kind: "chain", label: "目前的簽署" }}
      to={
        passkey
          ? { kind: "passkey", label: linkablePasskey(passkey).label }
          : { kind: "computer", label: "這台電腦" }
      }
      link="重設"
      phase={phase}
      severed
    />
  );
  const exit = stage === "review" ? onClose : () => setStage("review");
  return (
    <CeremonyOverlay
      open
      busy={busy}
      onCancel={() => (stage === "sign" ? exitRef.current() : exit())}
    >
      {stage === "sign" && passkey ? (
        <SignStage
          stepKey="sign"
          enterFrom="right"
          eyebrow="重設簽署"
          machine="你的帳號"
          hero={hero}
          title="用 Passkey 重設"
          lead="重設後，只有這把 Passkey 能簽署。"
          actionLabel="用 Passkey 重設"
          doneTitle="已重設簽署"
          backLabel="返回"
          onBack={() => setStage("review")}
          onBusy={setBusy}
          exitRef={exitRef}
          prepare={async () => {
            const root = linkablePasskey(passkey);
            const [input, signers] = await Promise.all([
              signingInput(chainRootDocument(userId, root)),
              portalChainPasskeys([passkey]),
            ]);
            return { input, chain: signers, review: describeChainRoot() };
          }}
          submit={async (envelope) => {
            await resetChain({ chainRoot: envelope });
          }}
          onFinish={() => {
            onReset();
            onClose();
          }}
        />
      ) : (
        <Ceremony
          phase={stage === "terminal" ? "done" : "idle"}
          stepKey={stage}
          eyebrow="重設簽署"
          hero={hero()}
          title="重設簽署"
          lead="Passkey 無法開啟簽署時才使用。重設後無法復原。"
          action={{
            label: "繼續",
            tone: "destructive",
            onClick: () => setStage(passkey ? "sign" : "terminal"),
          }}
          exit={exit}
          closeLabel="取消"
          done={{
            title: "在電腦上完成重設",
            line: "執行下面的指令，重設後只有這台電腦能簽署。",
            onDone: onClose,
            children: <Terminal lines={["hsulab device reset"]} copy="hsulab device reset" />,
          }}
        >
          {stage === "review" && (
            <div className="grid gap-6 text-left">
              <ResetLines heading="一起移除" lines={removed} dot="bg-destructive" />
              <ResetLines heading="保留" lines={kept} dot="bg-muted-foreground/40" muted />
            </div>
          )}
        </Ceremony>
      )}
    </CeremonyOverlay>
  );
}

function ResetLines({
  heading,
  lines,
  dot,
  muted,
}: {
  heading: string;
  lines: string[];
  dot: string;
  muted?: boolean;
}) {
  return (
    <section className="grid gap-2" aria-label={heading}>
      <h2 className="text-[13px] font-medium text-muted-foreground">{heading}</h2>
      <ul className="grid gap-2 text-[16px] leading-relaxed">
        {lines.map((line) => (
          <li key={line} className={muted ? "flex gap-3 text-muted-foreground" : "flex gap-3"}>
            <span aria-hidden className={`mt-[0.65em] size-1.5 shrink-0 rounded-full ${dot}`} />
            <span className="min-w-0">{line}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Reason = "replace" | "lost";

/**
 * Remove a signer (a Passkey's signing, or a computer): why, then what it approved and what it
 * signed or is bound to. 遺失或被盜 turns both cascades on. When no Passkey is left to confirm it,
 * the sheet says which step comes first.
 */
export function RemoveSignerSheet({
  deviceKey,
  chain,
  title,
  submitLabel,
  warning,
  doneTitle = `${deviceKey.label} 不能再簽署`,
  onClose,
  onRemoved,
}: {
  deviceKey: DeviceKey;
  chain: DeviceChain;
  title: string;
  submitLabel: string;
  /** What cannot be undone. */
  warning?: string;
  doneTitle?: string;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [reason, setReason] = useState<Reason>("replace");
  const [revokeGrants, setRevokeGrants] = useState(false);
  const [removeApproved, setRemoveApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  // The choices hold still while removing (no change at once; greyed only past 300 ms).
  const slow = useDelayedPending(busy);
  const [error, setError] = useState("");
  const [grants] = useConnect(["key-grants", deviceKey.id], (signal) =>
    getKeyGrants(deviceKey.id, signal),
  );
  const [preview] = useConnect(["revoke-preview", deviceKey.id], (signal) =>
    getRevokePreview(deviceKey.id, signal),
  );
  const approved = preview.status === "ready" ? preview.value.approvedDevices : [];
  const revocation = useRevocationPrep(deviceKey.id, {
    lost: reason === "lost",
    alsoRemoveApproved: removeApproved,
    alsoRevokeGrants: revokeGrants,
  });
  const needsAnother =
    passkeys.status === "ready" &&
    needsAnotherPasskey(chain, passkeys.value, [
      deviceKey.id,
      ...(removeApproved ? approved.map((key) => key.id) : []),
    ]);
  return (
    <EditSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={title}
      submitLabel={submitLabel}
      busy={busy}
      error={error}
      onSubmit={() => {
        setBusy(true);
        setError("");
        const prep = revocation.prep;
        if (!prep) {
          setBusy(false);
          setError(revocation.error || "正在準備撤銷內容，請稍候。");
          return;
        }
        signRevocationDocuments(prep)
          .then((documents) => commitRevocation(prep, documents))
          .then((result) => {
            const more = result.revokedDeviceKeyIds.length - 1;
            toast.success(
              `${doneTitle}${more > 0 ? `，另有 ${more} 個裝置` : ""}${result.revokedGrants ? `，結束 ${result.revokedGrants} 項存取` : ""}`,
              { description: reconfirmWords(prep.connections) },
            );
            onRemoved();
          })
          .catch((failure: unknown) => {
            if (isStaleRevocation(failure)) revocation.refresh();
            setError(errorMessage(failure, "暫時無法移除。"));
          })
          .finally(() => setBusy(false));
      }}
    >
      <div className="grid gap-6">
        {warning && <Notice tone="warning">{warning}</Notice>}
        {needsAnother && <Notice tone="warning">{ANOTHER_PASSKEY_FIRST}</Notice>}
        <div className="grid gap-2">
          <p className="text-[13px] text-muted-foreground">原因</p>
          <Segmented
            label="原因"
            value={reason}
            onChange={(value) => {
              setReason(value);
              setRevokeGrants(value === "lost");
              setRemoveApproved(value === "lost");
            }}
            options={[
              { value: "replace", label: "換新裝置" },
              { value: "lost", label: "遺失或被盜" },
            ]}
          />
        </div>
        {revocation.prep && <ReconfirmList connections={revocation.prep.connections} />}
        {approved.length > 0 && (
          <Section caption="它核准加入的裝置" className="mb-0">
            {approved.map((key) => (
              <ValueRow key={key.id} icon={Laptop} label={key.label} />
            ))}
            <ToggleRow
              label="一併移除它加入的裝置"
              detail="遺失或被盜時建議移除。"
              checked={removeApproved}
              disabled={slow}
              onChange={(next) => !busy && setRemoveApproved(next)}
            />
          </Section>
        )}
        <Section caption="它簽署或綁定、仍有效的存取" className="mb-0">
          <PageState
            status={grants.status === "ready" || grants.status === "error" ? "ready" : "loading"}
            skeleton={<RowSkeleton detail />}
          >
            {grants.status === "error" ? (
              <ValueRow label="暫時無法讀取" muted />
            ) : grants.status !== "ready" ? null : grants.value.length === 0 ? (
              <ValueRow label="沒有" muted />
            ) : (
              grants.value.map((grant) => (
                <ValueRow
                  key={grant.grantId}
                  label={`${grant.machineName} · ${grant.granteeName}`}
                  detail={[
                    grantWordsFor(grant.permissions),
                    grant.expiresAt ? left(grant.expiresAt) : "不限期",
                    grant.relation === "bound" ? "綁定這台裝置，一定會結束" : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                />
              ))
            )}
          </PageState>
          {grants.status === "ready" &&
            grants.value.some((grant) => grant.relation === "signed") && (
              <ToggleRow
                label="一併撤銷它簽署的存取"
                detail={
                  reason === "lost"
                    ? "遺失或被盜時建議撤銷，之後可以用其他裝置重新簽署。"
                    : "換新裝置時可以保留。"
                }
                checked={revokeGrants}
                disabled={slow}
                onChange={(next) => !busy && setRevokeGrants(next)}
              />
            )}
        </Section>
      </div>
    </EditSheet>
  );
}
