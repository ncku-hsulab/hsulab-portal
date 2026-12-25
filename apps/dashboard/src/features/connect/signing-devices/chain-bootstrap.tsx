import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { useQueryClient } from "@tanstack/react-query";

import {
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type ReactNode,
} from "react";
import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { useAddPasskey } from "@/features/account/lib/add-passkey";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import {
  getBoundReauthOptions,
  passkeyError,
  reverifyWithPasskey,
} from "@/features/auth/lib/passkeys";
import { useChallengeCache } from "@/features/auth/lib/passkey-challenge";
import { registerSessionKey } from "../session/binding";
import { sessionKeysSupported } from "../session/store";
import { useResource } from "@/hooks/use-resource";
import { createChainRoot, getDeviceChain, listMachines, resetChain } from "../api/client";
import { errorMessage } from "@/lib/errors";
import { ConnectError, RETIRED_PASSKEY } from "../api/request";
import { keyIdOf } from "../signing/bytes";
import type { DeviceChain } from "../api/types";
import type { Envelope } from "../signing/ceremony";
import { useConnect, useConnectRefresh } from "../lib/query";
import { portalChainPasskeys } from "../signing/ceremony";
import { chainRootDocument, signingInput } from "../signing/document";
import { SignStage } from "../signing/sign-stage";
import { activeSigners } from "./active-signers";
import { joinChain } from "./join-chain";
import { linkablePasskey, passkeyCanSign } from "./linkable-passkey";
import { Ceremony, type StagePhase } from "@ncku-hsulab/ui/full-screen";
import { DocLink } from "@/features/docs/doc-link";
import { FlowHero } from "@/features/connect/lib/ceremony-hero";

/*
 * 「先建立你的簽名裝置」 (first run, 2026-11-30): every flow that ends in a signature checks the
 * person's signing chain up front. With none, it inserts this step instead of an error: one of
 * their Portal Passkeys signs the chain root (the same document as 簽名裝置 › 建立簽名鏈), and the
 * flow continues. Without any Passkey it first offers to add one, here (帳號安全's own
 * registration, behind the usual re-verification). Never a dead end, never "log in".
 */

/**
 * A chain whose signers were all revoked or removed (2026-12-04: a person removed their last Passkey). It
 * cannot sign, and Connect keeps its rows, so a new root starts a new generation (a reset), not a
 * first chain. Pure, for tests.
 */
export const chainEnded = (
  chain: Pick<DeviceChain, "keys">,
  passkeys: readonly Pick<Passkey, "credentialId">[] | null,
) => chain.keys.length > 0 && activeSigners(chain, passkeys).length === 0;

/** Codes that mean the chain is not what this screen read: read it again instead of failing. */
const staleChainCodes = new Set(["chain_exists", "passkey_not_in_chain"]);
const staleChain = (failure: unknown) =>
  failure instanceof ConnectError && !!failure.code && staleChainCodes.has(failure.code);

/**
 * Roots the chain with a Passkey-signed root document. Never ends at 「你已經有簽名鏈」: an ended
 * chain is reset with the same document, and a chain someone created meanwhile is simply used.
 */
export async function rootChain(envelope: Envelope) {
  try {
    await createChainRoot(envelope);
    return;
  } catch (failure) {
    if (!staleChain(failure)) throw failure;
  }
  const [chain, passkeys] = await Promise.all([getDeviceChain(), getPasskeys()]);
  if (activeSigners(chain, passkeys).length > 0) return;
  await resetChain({ chainRoot: envelope });
}

/** The Passkeys that can sign for Connect: the only ones offered as a signer or chain root. */
export const signingPasskeys = <T extends { canSign?: boolean }>(passkeys: T[]) =>
  passkeys.filter(passkeyCanSign);

/**
 * The Passkey that roots a new chain: the most recently used one that can sign and never stopped
 * signing (`retired`, by credential ID: Connect refuses those with 409 root_key_revoked, since relays
 * and daemons refuse them by key ID). Pure, for tests.
 */
export function rootCandidate(
  passkeys: Passkey[],
  retired: ReadonlySet<string> = new Set(),
): Passkey | undefined {
  return signingPasskeys(passkeys)
    .filter((passkey) => !retired.has(passkey.credentialId))
    .sort((a, b) => (b.lastUsedAt ?? b.createdAt).localeCompare(a.lastUsedAt ?? a.createdAt))[0];
}

/*
 * 停止簽署 is permanent (user decision 2026-12-06): a Passkey that once stopped signing never signs
 * again. Connect lists those keys (`retiredKeyIds`); an older Connect does not, so a 409
 * root_key_revoked also marks the Passkey here for the rest of this tab.
 */
const refusedHere = new Set<string>();
const listeners = new Set<() => void>();
let refusedVersion = 0;

/** After Connect answered root_key_revoked for this Passkey. */
export function markRetired(credentialId: string) {
  refusedHere.add(credentialId);
  refusedVersion += 1;
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether a failure is Connect's refusal of a Passkey that stopped signing before. */
export const retiredRefusal = (failure: unknown) =>
  failure instanceof ConnectError &&
  (failure.code === "root_key_revoked" || failure.code === "device_key_revoked");

/**
 * The credential IDs of the person's Passkeys that stopped signing for good: listed by Connect,
 * revoked in the current chain, or refused in this tab. Empty until the key IDs are computed.
 */
export function useRetiredPasskeys(
  passkeys: Passkey[] | null,
  chain: Pick<DeviceChain, "keys" | "retiredKeyIds"> | null,
): ReadonlySet<string> {
  const version = useSyncExternalStore(subscribe, () => refusedVersion);
  const [listed, setListed] = useState<string[]>([]);
  const retiredIds = chain?.retiredKeyIds.join(",") ?? "";
  const ids = passkeys?.map((passkey) => passkey.credentialId).join(",") ?? "";
  useEffect(() => {
    let live = true;
    const wanted = new Set(retiredIds ? retiredIds.split(",") : []);
    if (!passkeys?.length || !wanted.size) {
      setListed([]);
      return;
    }
    void Promise.all(
      passkeys.map(async (passkey) =>
        wanted.has(await keyIdOf(passkey.publicKey)) ? passkey.credentialId : null,
      ),
    ).then(
      (found) => live && setListed(found.filter((value): value is string => value !== null)),
      () => undefined,
    );
    return () => void (live = false);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- keyed by the IDs, not the arrays
  }, [ids, retiredIds]);
  return useMemo(() => {
    const revokedHere =
      chain?.keys
        .filter((key) => key.kind === "PASSKEY" && key.revokedAt && key.credentialId)
        .map((key) => key.credentialId!) ?? [];
    return new Set([...listed, ...revokedHere, ...refusedHere]);
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- version tracks refusedHere
  }, [listed, chain, version]);
}

export { RETIRED_PASSKEY };

export function ChainBootstrap({
  eyebrow,
  purpose,
  next,
  stepKey = "chain",
  enterFrom,
  onReady,
  onCancel,
  cancelLabel = "取消",
}: {
  eyebrow?: ReactNode;
  /** What the chain is for here: 「核准 gpu3 加入」, 「核准 王小明 的請求」. */
  purpose: string;
  /** A Passkey prompt that follows, said before it comes (「等一下加入機器時會再確認一次。」). */
  next?: string;
  stepKey?: string;
  enterFrom?: "right" | "left";
  /** The chain exists now; the flow continues. */
  onReady: () => void;
  onCancel: () => void;
  cancelLabel?: string;
}) {
  const [passkeys, reloadPasskeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal));
  const retired = useRetiredPasskeys(
    passkeys.status === "ready" ? passkeys.value : null,
    chain.status === "ready" ? chain.value : null,
  );
  const client = useQueryClient();
  const reread = () => client.invalidateQueries({ queryKey: ["connect", "device-keys"] });
  // Whether the same-layout placeholder was on screen: the loaded step then appears in place.
  const [placeholder] = useState(() => passkeys.status !== "ready");
  const hero = (phase: StagePhase = "idle", label = "Passkey") => (
    <FlowHero
      from={{ kind: "passkey", label }}
      to={{ kind: "chain", label: "你的帳號" }}
      link="開啟"
      phase={phase}
    />
  );

  // Loading looks exactly like the step it becomes (same sentence, the action not yet
  // available), so nothing flashes or moves when the Passkeys arrive. Only a real failure says so.
  const lead = "機器只接受你確認過的變更。只需開啟一次。";
  const actionLabel = "用 Passkey 開啟";
  const announced = next && <NextPrompt text={next} />;
  const mechanism = (
    <p>
      開啟後，這把 Passkey 是你簽署的起點；HsuLab 只能加入你新增的 Passkey，不能代你簽署其他變更。{" "}
      <DocLink topic="connect-signing" section="chain" />
    </p>
  );
  if (passkeys.status !== "ready" || chain.status === "loading") {
    const failed = passkeys.status === "error";
    return (
      <Ceremony
        phase="idle"
        stepKey={stepKey}
        enterFrom={enterFrom}
        eyebrow={eyebrow}
        hero={hero()}
        title="開啟簽署"
        lead={failed ? "讀不到你的 Passkey，請再試一次。" : lead}
        meta={failed ? undefined : announced}
        technical={failed ? undefined : mechanism}
        action={
          failed
            ? { label: "再試一次", onClick: reloadPasskeys }
            : {
                label: actionLabel,
                icon: <PasskeyIcon aria-hidden />,
                pending: true,
                onClick: () => undefined,
              }
        }
        exit={onCancel}
        closeLabel={cancelLabel}
      />
    );
  }

  const root = rootCandidate(passkeys.value, retired);
  if (!root)
    return (
      <AddPasskeyStep
        stepKey={`${stepKey}-passkey`}
        enterFrom={enterFrom}
        eyebrow={eyebrow}
        hero={hero()}
        purpose={purpose}
        {...unusable(passkeys.value, retired)}
        cancelLabel={cancelLabel}
        // It joined a chain whose signers were all removed: signing is on again. If not, the host looks again
        // first: it may have another way on (PasskeyGate).
        onAdded={(signs) => (signs ? onReady() : void reread().then(reloadPasskeys))}
        onCancel={onCancel}
      />
    );

  const label = linkablePasskey(root).label;
  // One Passkey roots the chain and authorizes this browser (PROTOCOL.md 12.3.4): a change that
  // follows then signs with no prompt. Adding a machine or a computer still asks for the Passkey
  // (session/signer.ts), which `next` announces. A browser that cannot keep a key signs the root
  // document. An ended chain is not rooted again: a Passkey joins it.
  const ended = chain.status === "ready" && chainEnded(chain.value, passkeys.value);
  if (ended)
    return (
      <ReopenSigningStep
        key={root.credentialId}
        stepKey={stepKey}
        enterFrom={enterFrom}
        eyebrow={eyebrow}
        passkey={root}
        purpose={purpose}
        next={next}
        cancelLabel={cancelLabel}
        onDone={onReady}
        onCancel={onCancel}
      />
    );
  if (sessionKeysSupported())
    return (
      <BindStep
        stepKey={stepKey}
        enterFrom={enterFrom}
        eyebrow={eyebrow}
        hero={hero}
        label={label}
        lead={lead}
        next={announced}
        technical={mechanism}
        actionLabel={actionLabel}
        cancelLabel={cancelLabel}
        onReady={() => {
          void reread().then(onReady);
        }}
        onStale={() => void reread()}
        onCancel={onCancel}
      />
    );
  return (
    <SignStage
      stepKey={stepKey}
      enterFrom={enterFrom}
      still={placeholder}
      eyebrow={eyebrow}
      machine="你的帳號"
      hero={(phase) => hero(phase, label)}
      title="開啟簽署"
      lead={lead}
      actionLabel={actionLabel}
      showResult={false}
      backLabel={cancelLabel}
      onBack={onCancel}
      prepare={async () => {
        const current = await getDeviceChain();
        const passkey = linkablePasskey(root);
        const [input, signers] = await Promise.all([
          signingInput(chainRootDocument(current.userId, passkey)),
          portalChainPasskeys([root]),
        ]);
        return {
          input,
          chain: signers,
          review: {
            sentence: [{ text: "開啟簽署" }],
            note: "之後加入電腦或新裝置時，用這把 Passkey 核准。",
            rows: [],
            also: [],
            risks: [],
            from: 0,
            to: 0,
          },
        };
      }}
      submit={async (envelope) => {
        await rootChain(envelope);
      }}
      onFinish={() => {
        void reread().then(onReady);
      }}
    >
      {announced}
    </SignStage>
  );
}

/** The line that announces the Passkey prompt after this one. */
const NextPrompt = ({ text }: { text: string }) => (
  <p className="text-[15px] text-foreground/80">{text}</p>
);

/**
 * Every signer was removed (an ended chain): a Passkey joins the same chain, so the machines keep
 * trusting it. When it cannot join, the Passkey starts a new chain (`RestartSigningStep`).
 */
export function ReopenSigningStep(props: Omit<ComponentProps<typeof RestartSigningStep>, "first">) {
  const { passkey, purpose, next, stepKey, enterFrom, eyebrow, cancelLabel, onDone, onCancel } =
    props;
  const reauth = useReauth();
  const refresh = useConnectRefresh();
  const [restart, setRestart] = useState(false);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  if (restart) return <RestartSigningStep {...props} />;

  async function reopen() {
    setWorking(true);
    setError("");
    try {
      if ((await reauth(() => joinChain(passkey))) !== "joined") return setRestart(true);
      await refresh();
      onDone();
    } catch (failure) {
      if (failure instanceof ReauthCancelled) return;
      // It stopped signing before: the host goes on with another Passkey.
      if (retiredRefusal(failure)) markRetired(passkey.credentialId);
      setError(errorMessage(failure, "暫時無法開啟簽署，請再試一次。"));
    } finally {
      setWorking(false);
    }
  }

  return (
    <Ceremony
      phase="idle"
      stepKey={stepKey}
      enterFrom={enterFrom}
      eyebrow={eyebrow}
      title="重新開啟簽署"
      lead={`讓「${linkablePasskey(passkey).label}」能簽署，就能${purpose}。`}
      meta={next && <NextPrompt text={next} />}
      problem={error || undefined}
      action={{
        label: working ? "請稍候…" : "開啟簽署",
        disabled: working,
        onClick: () => void reopen(),
      }}
      exit={working ? undefined : onCancel}
      closeLabel={cancelLabel}
    />
  );
}

/**
 * A chain that a Passkey cannot join: one Passkey signs a new root, which Connect takes as a
 * reset, the same request and the same connect.chain_reset notice as 重設. Machines that trusted the
 * old signers say so here, as the reset ceremony does: each needs `hsulab connect machine reset-lock`.
 * The sign-in's browser key is registered right after, so what follows needs no further prompt
 * beyond what it signs itself.
 */
export function RestartSigningStep({
  stepKey,
  enterFrom,
  eyebrow,
  passkey,
  purpose,
  next,
  first = false,
  replace = false,
  cancelLabel = "取消",
  onDone,
  onCancel,
}: {
  stepKey?: string;
  enterFrom?: "right" | "left";
  eyebrow?: ReactNode;
  passkey: Passkey;
  /** What it is for here: 「核准 henrys-macbook」. */
  purpose: string;
  /** A Passkey prompt that follows, said before it comes. */
  next?: string;
  /** No signer was ever added (an empty chain): 開啟, not 重新開啟, and no machine to re-lock. */
  first?: boolean;
  /** The chain is of no use even if it still has signers (`restart` in join-chain.ts). */
  replace?: boolean;
  cancelLabel?: string;
  onDone: () => void;
  onCancel: () => void;
}) {
  const client = useQueryClient();
  const [machines] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal), {
    enabled: !first,
  });
  const owned =
    machines.status === "ready" ? machines.value.items.filter((machine) => machine.mine) : [];
  const label = linkablePasskey(passkey).label;
  return (
    <SignStage
      stepKey={stepKey}
      enterFrom={enterFrom}
      eyebrow={eyebrow}
      machine="你的帳號"
      // No diagram: the Passkey is named in the line, and that is all it would show.
      hero={() => null}
      title={first ? "開啟簽署" : "重新開啟簽署"}
      lead={`用「${label}」${first ? "開啟" : "重新開啟"}，就能${purpose}。`}
      technical={false}
      actionLabel="用 Passkey 開啟"
      showResult={false}
      backLabel={cancelLabel}
      onBack={onCancel}
      prepare={async () => {
        const current = await getDeviceChain();
        const [input, signers] = await Promise.all([
          signingInput(chainRootDocument(current.userId, linkablePasskey(passkey))),
          portalChainPasskeys([passkey]),
        ]);
        return {
          input,
          chain: signers,
          review: {
            sentence: [{ text: first ? "開啟簽署" : "重新開啟簽署" }],
            note: "之後加入電腦或新裝置時，用這把 Passkey 核准。",
            rows: [],
            also: [],
            risks: [],
            from: 0,
            to: 0,
          },
        };
      }}
      submit={async (envelope) => {
        try {
          await (replace ? resetChain({ chainRoot: envelope }) : rootChain(envelope));
        } catch (failure) {
          // It stopped signing before: the host offers 新增 Passkey and goes on with the new one.
          if (retiredRefusal(failure)) markRetired(passkey.credentialId);
          throw failure;
        }
      }}
      onFinish={() => {
        // The sign-in already delegated this browser to the same Passkey: no new prompt.
        void registerSessionKey()
          .catch(() => undefined)
          .then(() => client.invalidateQueries({ queryKey: ["connect"] }))
          .then(onDone);
      }}
    >
      {next && <NextPrompt text={next} />}
      {!first && owned.length > 0 && (
        <p className="text-[13px] text-pretty text-muted-foreground">
          {owned.length === 1 ? `「${owned[0]!.name}」` : `你的 ${owned.length} 台機器`}
          {owned.length === 1 ? "需要" : "各需要"}執行一次{" "}
          <code className="font-mono">hsulab connect machine reset-lock</code>
          ，改由新的簽署裝置管理。
        </p>
      )}
    </SignStage>
  );
}

/**
 * 開啟簽署 with this browser's key: one Passkey re-check signs this browser's delegation, and
 * Connect roots the empty chain with that Passkey when the delegation is registered. Right after
 * a new Passkey is created this is the second and last prompt (decision 4, 2026-12-03).
 */
function BindStep({
  stepKey,
  enterFrom,
  eyebrow,
  hero,
  label,
  lead,
  next,
  technical,
  actionLabel,
  cancelLabel,
  onReady,
  onStale,
  onCancel,
}: {
  stepKey: string;
  enterFrom?: "right" | "left";
  eyebrow?: ReactNode;
  hero: (phase?: StagePhase, label?: string) => ReactNode;
  label: string;
  lead: string;
  next: ReactNode;
  technical: ReactNode;
  actionLabel: string;
  cancelLabel: string;
  onReady: () => void;
  /** The chain is not what was read (created elsewhere, or ended): read it again and go on. */
  onStale: () => void;
  onCancel: () => void;
}) {
  const challenge = useChallengeCache(getBoundReauthOptions, true);
  const [phase, setPhase] = useState<StagePhase>("idle");
  const [error, setError] = useState("");
  return (
    <Ceremony
      phase={phase === "done" ? "idle" : phase}
      stepKey={stepKey}
      enterFrom={enterFrom}
      eyebrow={eyebrow}
      hero={hero(phase, label)}
      title="開啟簽署"
      lead={lead}
      meta={next}
      technical={technical}
      problem={error || undefined}
      action={{
        label: actionLabel,
        icon: <PasskeyIcon aria-hidden />,
        disabled: phase === "waiting",
        // Straight from the click: the Passkey request starts before any await (WebKit).
        onClick: () => {
          setError("");
          setPhase("waiting");
          void reverifyWithPasskey(challenge.take())
            .then(() => registerSessionKey())
            .then((record) => {
              if (!record?.registeredId) throw new Error("not registered");
              onReady();
            })
            .catch((failure: unknown) => {
              setPhase("idle");
              if (staleChain(failure)) return onStale();
              setError(
                failure instanceof Error && failure.message === "not registered"
                  ? "HsuLab Connect 暫時沒有回應，請再試一次。"
                  : passkeyError(failure),
              );
            });
        },
      }}
      exit={phase === "waiting" ? undefined : onCancel}
      closeLabel={cancelLabel}
      waiting={{ title: "請用 Passkey 確認", hint: "依裝置的提示操作" }}
    />
  );
}

/**
 * No Passkey on the account yet: add one right here (帳號安全's registration, behind the usual
 * re-verification), then the flow goes on with it.
 */
export function AddPasskeyStep({
  stepKey,
  enterFrom,
  eyebrow,
  hero,
  purpose,
  unsupported = 0,
  retired = 0,
  cancelLabel = "取消",
  onAdded,
  onCancel,
}: {
  stepKey?: string;
  enterFrom?: "right" | "left";
  eyebrow?: ReactNode;
  hero?: ReactNode;
  purpose: string;
  /** How many Passkeys the account has that cannot sign for Connect (none usable, all of them). */
  unsupported?: number;
  /** How many of them stopped signing for good (停止簽署). */
  retired?: number;
  cancelLabel?: string;
  /** `signs`: it can sign already. */
  onAdded: (signs: boolean) => void;
  onCancel: () => void;
}) {
  const addPasskey = useAddPasskey();
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  return (
    <Ceremony
      phase="idle"
      stepKey={stepKey}
      enterFrom={enterFrom}
      eyebrow={eyebrow}
      hero={hero}
      title={
        // Breaks at the space or the comma, never inside 「支援」.
        <span className="[word-break:keep-all]">{addPasskeyTitle(unsupported, retired)}</span>
      }
      lead={retired ? `停止簽署是永久的。新增一把，就能${purpose}。` : `新增後就能${purpose}。`}
      problem={error || undefined}
      action={{
        label: adding ? "請在裝置上確認…" : "新增 Passkey",
        disabled: adding,
        onClick: () => {
          setAdding(true);
          setError("");
          void addPasskey()
            // What comes next depends on whether it signs.
            .then(({ signs }) => signs)
            .then(onAdded)
            .catch((failure: unknown) => {
              if (!(failure instanceof ReauthCancelled)) setError(passkeyError(failure));
            })
            .finally(() => setAdding(false));
        },
      }}
      exit={adding ? undefined : onCancel}
      closeLabel={cancelLabel}
    />
  );
}

/** Why no Passkey can root a chain: how many cannot sign, how many stopped signing. Pure, for tests. */
export function unusable(passkeys: Passkey[], retired: ReadonlySet<string>) {
  const able = signingPasskeys(passkeys);
  return {
    unsupported: passkeys.length - able.length,
    retired: able.filter((passkey) => retired.has(passkey.credentialId)).length,
  };
}

/** The add-a-Passkey step's title, by how many unusable Passkeys there are. Pure, for tests. */
export function addPasskeyTitle(unsupported: number, retired = 0) {
  if (retired > 0) return retired === 1 ? "這把 Passkey 已停止簽署" : "你的 Passkey 都已停止簽署";
  if (unsupported === 0) return "先新增 Passkey";
  return unsupported === 1 ? "這把 Passkey 不支援簽署" : "你的 Passkey 都不支援簽署";
}
