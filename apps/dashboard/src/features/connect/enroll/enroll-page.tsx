import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { m, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { InitialAvatar } from "@ncku-hsulab/ui/initial-avatar";
import { Segmented } from "@ncku-hsulab/ui/segmented";
import {
  ActionRow,
  FieldRow,
  ProfileRow,
  Section,
  ToggleRow,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { OtpInput } from "@/features/auth/components/otp-input";
import { displayCode } from "@/features/auth/components/otp-code";
import {
  approveEnrollment,
  getDeviceChain,
  getMachine,
  previewEnrollment,
  setAutoUpdate,
} from "../api/client";
import type {
  DeviceChain,
  EnrollmentPreview,
  MachineDetail,
  MachineKind,
  Signer,
} from "../api/types";
import { isConnectError } from "../api/request";
import type { ConnectNav, Viewer } from "../connect-page";
import { cliCommands } from "../lib/cli-commands";
import { Terminal } from "../lib/ui";
import { useConnect, useConnectRefresh, type ConnectResource } from "../lib/query";
import { CODE_CHECK_MS, codeEnded, lifeWords, useCodeLife } from "./code-life";
import { dropWords, hasReported, keepWords, NamedWords, OwnerWords } from "./join-words";
import { useFirstAccess } from "../machines/first-access";
import { canSignMesh } from "../machines/mesh-read";
import { SignStage } from "../signing/sign-stage";
import { ChainBootstrap, hasSigningChain } from "../signing-devices/chain-bootstrap";
import { chainPasskeys, ownerChainProof } from "../signing/ceremony";
import type { Review } from "../signing/describe";
import {
  applyChange,
  APPROVAL_TYPE,
  approvalBundle,
  openApprovalDraft,
  openSignable,
  ownerChain,
  signingInput,
  SigningError,
} from "../signing/document";
import { keyWords, signerChainWords } from "../signing/fingerprint";
import { isObject, type JsonObject } from "@/lib/connect-jcs";
import { CODE_LENGTH } from "./add-page";
import { DocLink } from "@/features/docs/doc-link";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import {
  Ceremony,
  CeremonyHeader,
  CeremonyRoute,
  type StagePhase,
} from "@ncku-hsulab/ui/full-screen";
import { FlowHero } from "@/features/connect/lib/ceremony-hero";

type Defaults = { ssh: boolean; portalCert: boolean; admins: boolean; autoUpdate: boolean };

/** 「3 位管理員都可以簽署變更」: how many answer for a lab machine; `SignerNames` says who. */
export const signersLine = (count: number) =>
  count === 1 ? "1 位管理員可以簽署變更" : `${count} 位管理員都可以簽署變更`;

const signerName = (signer: Pick<Signer, "name" | "userId">) =>
  signer.name || `成員 ${signer.userId.slice(0, 8)}`;

/** The review of a genesis document (version 1): what the new machine will allow. */
export function describeGenesis(document: JsonObject, name: string, signers: Signer[]): Review {
  const ssh = (document.ssh ?? {}) as JsonObject;
  const admins = (document.adminsAllowed ?? {}) as JsonObject;
  const lab = document.kind === "LAB";
  return {
    sentence: [{ text: `把 ${name} 加入成為${lab ? "實驗室" : "你的個人"}機器。` }],
    rows: [
      { label: "類型", value: lab ? "實驗室機器" : "個人機器" },
      // A lab machine's are a group of their own on the same screen (`SignerNames`).
      ...(lab ? [] : [{ label: "簽署者", value: signers.map(signerName).join("、") }]),
      { label: "SSH", value: ssh.enabled === true ? "開啟" : "關閉" },
      { label: "用 HsuLab 帳號登入", value: ssh.portalCert === true ? "開啟" : "關閉" },
      {
        label: "允許管理員連線",
        value: admins.tunnel === true ? "允許" : "不允許",
        tone: admins.tunnel === true ? "warn" : undefined,
      },
      { label: "分享對象", value: "沒有" },
    ],
    also: [`把 ${name} 的機器金鑰連到你的帳號（讓它可以代你轉發）`],
    risks: admins.tunnel === true ? [`允許管理員：所有管理員都可以開啟到 ${name} 的轉發。`] : [],
    from: 0,
    to: 1,
  };
}

/**
 * The machine key of the approval draft, for the words compared on the confirm step. The full
 * check (`openApprovalDraft`, against the approver's chain) runs before signing.
 */
export async function draftMachineKey(preview: EnrollmentPreview): Promise<string | null> {
  const bundle = await openSignable(preview.approvalDraft, APPROVAL_TYPE);
  const link = isObject(bundle.machineLink) ? bundle.machineLink : {};
  const newKey = isObject(link.newKey) ? link.newKey : {};
  return typeof newKey.publicKey === "string" ? newKey.publicKey : null;
}

/** Its six words. */
async function draftWords(preview: EnrollmentPreview): Promise<string[]> {
  const key = await draftMachineKey(preview);
  if (!key) throw new Error("no machine key");
  return keyWords(key);
}

/**
 * The one document a method-A approval signs (T-B5): the server's bundle, checked against the
 * approver's chain, with the person's starting settings applied to the genesis. One Passkey.
 */
export async function prepareApproval(
  preview: EnrollmentPreview,
  viewer: Pick<Viewer, "id">,
  defaults: Pick<Defaults, "ssh" | "portalCert" | "admins">,
  chain: DeviceChain,
) {
  const replayed = await ownerChain(chain.userId, chain.links);
  const opened = await openApprovalDraft(preview.approvalDraft, {
    machineId: preview.machineId,
    ownerId: viewer.id,
    kind: preview.kind,
    signers: preview.signers,
    chain: replayed,
  });
  let genesis = applyChange(opened.genesis, { kind: "set-ssh", enabled: defaults.ssh });
  genesis = applyChange(genesis, {
    kind: "set-portal-cert",
    enabled: defaults.ssh && defaults.portalCert,
  });
  genesis = applyChange(genesis, { kind: "set-admins", tunnel: defaults.admins, sshAccounts: [] });
  return { genesis, input: await signingInput(approvalBundle(genesis, opened.machineLink)) };
}

const allSteps = ["code", "chain", "confirm", "settings", "sign", "done"] as const;
type Step = (typeof allSteps)[number];

/**
 * What the preview read means for the person (first run, 2026-11-30). Connect answers
 * `GET /enrollments/by-code/{code}` with 422 `no_signer_chain` for an approver without a chain
 * root: that is a step to take (create the chain), not an error. Pure, for tests.
 */
export function previewState(
  preview: ConnectResource<unknown>,
  kind: MachineKind | null,
):
  | "ready"
  | "loading"
  | "needs-chain"
  | "not-found"
  | "lab-admin"
  | "no-admin-signers"
  | "rate-limited"
  | "failed" {
  // Connect answers 404 for a code it never had and for one that ended or was used.
  if (preview.status === "ready") return preview.value === null ? "not-found" : "ready";
  if (preview.status === "loading") return "loading";
  if (preview.code === "no_signer_chain") return "needs-chain";
  if (preview.httpStatus === 429) return "rate-limited";
  if (preview.code === "no_admin_signers") return "no-admin-signers";
  if (preview.httpStatus === 403 && kind === "LAB") return "lab-admin";
  return "failed";
}

/** Why the other type could not be chosen, in one line. Null: the code itself could not be read. */
export function kindRefused(state: ReturnType<typeof previewState>): string | null {
  switch (state) {
    case "lab-admin":
      return "只有管理員可以加入實驗室機器。";
    case "no-admin-signers":
      return "目前沒有可以簽署的管理員，先加入成個人機器。";
    case "rate-limited":
      return "嘗試太頻繁，等一分鐘再改類型。";
    case "failed":
      return "類型沒有改成，請再試一次。";
    default:
      return null;
  }
}

/** The preview, or null for a code Connect does not find (any more). */
const readCode = (userCode: string, kind: MachineKind | null, signal: AbortSignal) =>
  previewEnrollment(userCode, kind ?? undefined, signal).catch((failure: unknown) => {
    if (isConnectError(failure) && failure.httpStatus === 404) return null;
    throw failure;
  });

type Finished = {
  id: string;
  name: string;
  kind: MachineKind;
  words: string[];
  /** Connect's words are the ones computed here. */
  same: boolean;
};

/** How often the last step looks for the machine, also when Connect could not be reached. */
const JOIN_POLL_MS = 5_000;
/** After this long without the machine, the last step says how to start over. */
const JOIN_SLOW_MS = 60_000;

type EnrollProps = {
  code: string;
  viewer: Viewer;
  nav: ConnectNav;
  /** The machine was approved and its words agree, by name; its terminal is still to be answered. */
  onAdded?: (machine: string) => void;
};

/**
 * /connect/enroll (method A): approve a machine that showed a code, phone first. Every step,
 * the inserted 「先建立你的簽名裝置」 included, swaps inside one ceremony layer.
 */
export function EnrollPage(props: EnrollProps) {
  return (
    <CeremonyRoute>
      <EnrollFlow {...props} />
    </CeremonyRoute>
  );
}

function EnrollFlow({ code, viewer, nav, onAdded }: EnrollProps) {
  const normalized = code.replace(/[-\s]/g, "").toUpperCase();
  const [typed, setTyped] = useState(normalized);
  const [submitted, setSubmitted] = useState(normalized.length === CODE_LENGTH ? normalized : "");
  const [step, setStep] = useState<Step>(submitted ? "confirm" : "code");
  const [mismatch, setMismatch] = useState(false);
  const [kind, setKind] = useState<MachineKind | null>(null);
  const [defaults, setDefaults] = useState<Defaults>({
    ssh: true,
    portalCert: false,
    admins: false,
    autoUpdate: true,
  });
  const [finished, setFinished] = useState<Finished | null>(null);
  // Signed is not joined: the machine accepts it only after its terminal is answered, and then
  // comes online for the first time (reported over the realtime stream).
  const [machine] = useConnect(
    ["machine", finished?.id ?? null],
    (signal) => getMachine(finished!.id, signal),
    { enabled: finished !== null && step === "done", refreshMs: JOIN_POLL_MS },
  );
  const joined = finished !== null && machine.status === "ready" && hasReported(machine.value);
  const finishedId = finished?.id;
  useEffect(() => {
    if (joined && finishedId) dropWords(finishedId);
  }, [joined, finishedId]);
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!finishedId || joined) return;
    const timer = window.setTimeout(() => setSlow(true), JOIN_SLOW_MS);
    return () => window.clearTimeout(timer);
  }, [finishedId, joined]);
  const refresh = useConnectRefresh();
  const client = useQueryClient();
  const reduced = Boolean(useReducedMotion());
  const userCode = submitted ? displayCode(submitted) : "";
  // The chain first: without one Connect cannot draft the approval, and the person creates it here.
  const [chain, retryChain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    enabled: Boolean(userCode) && step !== "done",
  });
  const [bootstrapped, setBootstrapped] = useState(false);
  // Sent: from then on the code is used up, so it is not read again (it would no longer be found).
  const [approved, setApproved] = useState(false);
  /** Refused while signing: the code ended in between. */
  const [refused, setRefused] = useState(false);
  /** Sent, but no answer came: Connect may have taken it, and then the code is used up. */
  const [unsure, setUnsure] = useState(false);
  /** What is being signed: reading the code again must not change it, or the names beside it. */
  const [target, setTarget] = useState<EnrollmentPreview | null>(null);
  const chainMissing = chain.status === "ready" && !hasSigningChain(chain.value);
  const [preview, retry] = useConnect(
    ["enrollment", userCode, kind ?? "requested"],
    (signal) => readCode(userCode, kind, signal),
    {
      enabled:
        Boolean(userCode) &&
        step !== "done" &&
        !approved &&
        !refused &&
        chain.status === "ready" &&
        !chainMissing,
      refreshMs: CODE_CHECK_MS,
    },
  );
  // The last preview that was read stays while another one loads, or when it cannot be read: a
  // step already done is never lost.
  const read = preview.status === "ready" ? preview.value : null;
  const [held, setHeld] = useState<{ code: string; preview: EnrollmentPreview } | null>(null);
  if (read && read !== held?.preview) setHeld({ code: userCode, preview: read });
  const ready = read ?? (held?.code === userCode ? held.preview : null);
  // Found before and not any more: it ended (or another page used it).
  const [signing, setSigning] = useState(false);
  const expired =
    refused || (ready !== null && !approved && preview.status === "ready" && !preview.value);
  const life = useCodeLife(ready && !approved && !expired ? ready : null, retry);
  // Another type that cannot be chosen: the one before stays chosen, and the step says why.
  const [kindProblem, setKindProblem] = useState("");
  const state = previewState(preview, kind);
  if (ready && kind && ready.kind !== kind && preview.status === "error") {
    setKindProblem(kindRefused(state) ?? preview.message);
    setKind(ready.kind);
  }
  // The words of the machine key, computed here from the key in the approval draft.
  const [machineWords, setMachineWords] = useState<string[] | null>(null);
  const [draftBroken, setDraftBroken] = useState(false);
  /** The words the person compared: only that machine key is signed, whatever is read later. */
  const [compared, setCompared] = useState("");
  const latest = useRef(ready);
  useEffect(() => {
    latest.current = ready;
    let live = true;
    if (ready)
      void draftWords(ready)
        .then((words) => {
          if (!live) return;
          setMachineWords(words);
          setDraftBroken(false);
        })
        .catch(() => live && setDraftBroken(true));
    return () => void (live = false);
  }, [ready]);
  const back = () => nav.back({ name: "add" });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (typed.length !== CODE_LENGTH) return;
    setSubmitted(typed);
    setStep("confirm");
  }

  const toList = () => nav.back({ name: "machines", scope: "mine" });
  const lab = (finished ?? ready)?.kind === "LAB";
  /** Another code, from the start. */
  const newCode = () => {
    client.removeQueries({ queryKey: ["connect", "enrollment"] });
    setHeld(null);
    setMachineWords(null);
    setCompared("");
    setRefused(false);
    setUnsure(false);
    setTarget(null);
    setKind(null);
    setTyped("");
    setSubmitted("");
    setStep("code");
  };
  const needsChain = chainMissing || state === "needs-chain";
  // The chain step is shown in the bar only when this person needs (or needed) it.
  const steps = allSteps.filter((name) => name !== "chain" || needsChain || bootstrapped);
  const shown: Step =
    step === "confirm" && needsChain ? "chain" : step === "done" && !joined ? "sign" : step;
  const index = steps.indexOf(shown);
  // Each step mounts its own bar (in the layer's fixed header slot): it fills from where the
  // previous step left it, in step with the slide.
  const [bar, setBar] = useState({ index, from: index });
  if (bar.index !== index) setBar({ index, from: bar.index });
  const from = bar.index !== index ? bar.index : bar.from;
  const eyebrow = (
    <div className="grid justify-items-center gap-3">
      <span>
        {ready && step !== "done" && !mismatch && !(expired && !signing) ? (
          // Connect may not say when it ends: then how long a code lasts, never a made-up time.
          <span className="tabular-nums">
            代碼 {userCode} · {life === null ? "10 分鐘內有效" : lifeWords(life)}
          </span>
        ) : (
          "加入機器"
        )}
      </span>
      <CeremonyHeader>
        <ol aria-label="步驟" className="flex w-40 gap-1.5">
          {steps.map((name, position) => (
            <li
              key={name}
              aria-current={position === index ? "step" : undefined}
              className="h-1 flex-1 overflow-hidden rounded-full bg-foreground/10"
            >
              {/* Fills in step with the slide of the next step (same duration and easing). */}
              <m.span
                aria-hidden
                className="block h-full origin-left rounded-full bg-primary"
                initial={{ scaleX: position <= from ? 1 : 0 }}
                animate={{ scaleX: position <= index ? 1 : 0 }}
                transition={{ duration: reduced ? 0 : 0.36, ease: [0.22, 1, 0.36, 1] }}
              />
              <span className="sr-only">
                第 {position + 1} 步{position === index ? "（目前）" : ""}
              </span>
            </li>
          ))}
        </ol>
      </CeremonyHeader>
    </div>
  );
  const hero = (phase: StagePhase = "idle") => (
    <FlowHero
      from={{ kind: "machine", label: (finished ?? ready)?.name ?? "新機器" }}
      to={{ kind: lab ? "account" : "person", label: lab ? "實驗室" : viewer.username }}
      link="加入"
      phase={phase}
    />
  );

  if (mismatch)
    return (
      <Ceremony
        phase="done"
        stepKey="mismatch"
        eyebrow={eyebrow}
        title="已取消，沒有加入"
        done={{
          tone: "stop",
          title: "已取消，沒有加入",
          line: "若你沒有在機器上執行加入，可能有人在嘗試冒用你的帳號。",
          onDone: toList,
        }}
      />
    );
  if (step === "done" && finished && !finished.same)
    return (
      <Ceremony
        phase="done"
        stepKey="done"
        enterFrom="right"
        eyebrow={eyebrow}
        title="指紋對不上，不要加入"
        done={{
          tone: "stop",
          title: "指紋對不上，不要加入",
          line: "HsuLab Connect 回報的字和這裡算出的不一致。在終端機輸入 n，並通知管理員。",
          onDone: toList,
        }}
      />
    );
  if (step === "done" && finished && !joined)
    return (
      <Ceremony
        phase="idle"
        stepKey="join"
        enterFrom="right"
        eyebrow={eyebrow}
        hero={hero()}
        title="回到終端機完成"
        lead="終端機顯示同樣的 6 個字時，輸入 y。"
        notice={
          machine.status === "error" && machine.unreachable ? (
            <p className="text-center text-[14px] text-muted-foreground">
              HsuLab Connect 暫時無法連線。我們會自動重試。
            </p>
          ) : slow ? (
            <p className="text-center text-[14px] text-muted-foreground">
              還沒收到回報。終端機已關閉的話，到 {finished.name} 的設定移除，再重新加入。
            </p>
          ) : undefined
        }
        action={{
          label: `等待 ${finished.name}`,
          pending: true,
          onClick: () => undefined,
        }}
        exit={toList}
        closeLabel="稍後再說"
      >
        <OwnerWords kind={finished.kind} words={finished.words} />
      </Ceremony>
    );
  if (step === "done" && finished && machine.status === "ready")
    return (
      <Joined
        machine={machine.value}
        eyebrow={eyebrow}
        hero={hero("done")}
        // Inside another flow its own last step signs what is needed: nothing is asked twice.
        decide={onAdded === undefined}
        onOpen={() => nav.replace({ name: "machine", machine: finished.name, page: "overview" })}
        onLeave={toList}
      />
    );
  // Every step that has not signed yet stops with the code. A prompt already open answers first.
  if (expired && !signing)
    return (
      <CodeOver
        eyebrow={eyebrow}
        hero={hero()}
        ended
        unsure={unsure ? ready?.name : undefined}
        onNew={newCode}
        onExit={unsure ? toList : back}
      />
    );
  if (step === "code")
    return (
      <Ceremony
        phase="idle"
        stepKey="code"
        enterFrom="right"
        eyebrow={eyebrow}
        hero={hero()}
        title="輸入機器上的代碼"
        lead={`在要加入的機器上執行 ${cliCommands.addHere}，終端機會顯示 10 個英數字的代碼，10 分鐘內有效。`}
        action={{
          label: "繼續",
          disabled: typed.length !== CODE_LENGTH,
          onClick: () => {
            setSubmitted(typed);
            setStep("confirm");
          },
        }}
        exit={back}
        closeLabel="取消"
      >
        <form onSubmit={submit} className="mx-auto w-full max-w-sm" noValidate>
          <label htmlFor="enroll-code-input" className="sr-only">
            機器終端機上的代碼
          </label>
          <OtpInput
            id="enroll-code-input"
            value={typed}
            onChange={setTyped}
            length={CODE_LENGTH}
            kind="alphanumeric"
            name="enrollment-code"
            label="10 個英數字的加入代碼"
          />
        </form>
      </Ceremony>
    );
  if (chain.status === "error")
    return (
      <Ceremony
        phase="idle"
        stepKey="chain-error"
        enterFrom="right"
        eyebrow={eyebrow}
        hero={hero()}
        title="暫時無法讀取簽署狀態"
        lead={
          chain.unreachable
            ? "HsuLab Connect 暫時無法連線。我們會自動重試，你也可以現在再試一次。"
            : chain.message
        }
        action={{ label: "再試一次", onClick: retryChain }}
        exit={back}
        closeLabel="取消"
      />
    );
  if (needsChain && step === "confirm")
    return (
      <ChainBootstrap
        stepKey="chain"
        enterFrom="right"
        eyebrow={eyebrow}
        purpose="核准新機器加入"
        next="等一下加入機器時會再確認一次。"
        onReady={() => {
          setBootstrapped(true);
          retry();
        }}
        onCancel={back}
      />
    );
  const signStep = (ready: EnrollmentPreview) => (
    <SignStage
      enterFrom="right"
      eyebrow={eyebrow}
      machine={ready.name}
      hero={hero}
      signLabel="加入"
      showResult={false}
      backLabel="返回設定"
      onBack={() => {
        setTarget(null);
        setStep("settings");
      }}
      onBusy={setSigning}
      prepare={async () => {
        // As last read; it must still be the machine whose words were compared.
        const ready = latest.current!;
        setTarget(ready);
        if ((await draftWords(ready)).join(" ") !== compared)
          throw new SigningError(
            "machine_link_mismatch",
            "機器的金鑰和剛才比對的不一樣，已停止。沒有任何變更。",
          );
        const chain = await getDeviceChain();
        const [{ genesis, input }, passkeys, chains] = await Promise.all([
          prepareApproval(ready, viewer, defaults, chain),
          chainPasskeys(chain.keys),
          ownerChainProof(chain, { whole: true }),
        ]);
        return {
          input,
          chain: passkeys,
          chains,
          review: describeGenesis(genesis, ready.name, ready.signers),
        };
      }}
      submit={async (envelope) => {
        setApproved(true);
        await client.cancelQueries({ queryKey: ["connect", "enrollment"] });
        const approval = await approveEnrollment(ready.machineId, {
          userCode,
          kind: ready.kind,
          approval: envelope,
        }).catch((failure: unknown) => {
          // Not approved after all: the code may be read again (a retry re-prepares).
          setApproved(false);
          if (codeEnded(failure)) setRefused(true);
          setUnsure(isConnectError(failure) && failure.unreachable);
          throw failure;
        });
        if (!defaults.autoUpdate)
          await setAutoUpdate(approval.machineId, false).catch(() => undefined);
        const local = (await signerChainWords(ready.signers)).join(" ");
        const same = local === approval.signerChainWords && approval.machineWords === compared;
        const words = local.split(" ");
        if (same) keepWords(approval.machineId, words);
        setFinished({ id: approval.machineId, name: ready.name, kind: ready.kind, words, same });
        // Words that differ mean 不要加入: the host must not go on with this machine.
        if (same) onAdded?.(ready.name);
      }}
      onFinish={() => {
        // The code is used up: its preview would now answer 404.
        client.removeQueries({ queryKey: ["connect", "enrollment"] });
        setStep("done");
        void refresh();
      }}
    >
      {ready.kind === "LAB" && <SignerNames signers={ready.signers} />}
    </SignStage>
  );
  if (step === "sign" && ready) return signStep(target ?? ready);
  if (!ready) {
    if (state === "not-found")
      return <CodeOver eyebrow={eyebrow} hero={hero()} onNew={newCode} onExit={back} />;
    const labOnly = state === "lab-admin" || state === "no-admin-signers";
    return (
      <Ceremony
        phase="idle"
        stepKey="preview"
        enterFrom="right"
        eyebrow={eyebrow}
        hero={hero()}
        title={
          state === "rate-limited" ? (
            "稍後再試"
          ) : state === "no-admin-signers" ? (
            "目前沒有可以簽署的管理員"
          ) : labOnly ? (
            "只有管理員可以加入實驗室機器"
          ) : preview.status === "error" ? (
            "暫時無法讀取這台機器" // Reading: a small spinner in the title's place, only past 300 ms.
          ) : (
            <PendingIndicator
              pending
              label={chain.status === "loading" ? "正在確認簽署" : "正在讀取這台機器"}
            />
          )
        }
        lead={
          state === "rate-limited"
            ? "嘗試太頻繁，請等一分鐘後再試。"
            : state === "no-admin-signers"
              ? "管理員還沒開啟簽署。可以先加入成個人機器。"
              : labOnly
                ? "可以改成個人機器，只有你能為它簽署。"
                : preview.status === "error"
                  ? preview.unreachable
                    ? "HsuLab Connect 暫時無法連線。我們會自動重試，你也可以現在再試一次。"
                    : `${preview.message} 再試一次，或在機器上重新執行。`
                  : undefined
        }
        action={
          labOnly
            ? { label: "改成個人機器", onClick: () => setKind("PERSONAL") }
            : preview.status === "error"
              ? { label: "再試一次", onClick: retry }
              : undefined
        }
        exit={back}
        closeLabel="取消"
      />
    );
  }
  if (step === "confirm")
    return (
      <Ceremony
        phase="idle"
        stepKey="confirm"
        enterFrom="right"
        eyebrow={eyebrow}
        hero={hero()}
        title={draftBroken ? "加入內容對不上，已停止" : `比對 ${ready.name} 終端機上的 6 個字`}
        lead={
          draftBroken
            ? "入口收到的加入內容和機器的金鑰對不上。沒有任何變更。"
            : "一個一個對過，一樣才繼續。"
        }
        action={
          draftBroken
            ? { label: "完成", onClick: toList }
            : {
                label: "一樣，繼續",
                icon: <Check aria-hidden />,
                disabled: !machineWords,
                onClick: () => {
                  setCompared(machineWords!.join(" "));
                  setStep("settings");
                },
              }
        }
        quiet={draftBroken ? [] : [{ label: "不一樣", onClick: () => setMismatch(true) }]}
        // Leaving is not a mismatch: the code stays valid for later.
        exit={draftBroken ? toList : back}
        closeLabel={draftBroken ? "關閉" : "稍後再說"}
      >
        <Confirm preview={ready} words={machineWords} broken={draftBroken} />
      </Ceremony>
    );
  const switching = kind !== null && kind !== ready.kind;
  if (step === "settings")
    return (
      <Ceremony
        phase="idle"
        stepKey="settings"
        enterFrom="right"
        eyebrow={eyebrow}
        hero={hero()}
        title={`把 ${ready.name} 加入成為${lab ? "實驗室" : "你的個人"}機器`}
        lead="先決定一開始允許什麼，之後都可以在機器設定裡更改。"
        action={{
          label: "檢視並簽署",
          // The other type is on its way: what is signed is what is shown.
          disabled: switching || (lab && !viewer.isAdmin && !ready.joinTokenFixesKind),
          onClick: () => setStep("sign"),
        }}
        problem={kindProblem || undefined}
        exit={back}
        closeLabel="取消"
      >
        <Settings
          preview={ready}
          viewer={viewer}
          refreshing={switching}
          defaults={defaults}
          onChange={setDefaults}
          onKind={(next) => {
            setKindProblem("");
            setKind(next);
          }}
        />
      </Ceremony>
    );
  return null;
}

/**
 * The code is no good: it ended while this was open (`ended`), or was never found. Connect answers
 * a wrong code and an ended one alike, so the second says both; the way on is the same.
 */
function CodeOver({
  eyebrow,
  hero,
  ended = false,
  unsure,
  onNew,
  onExit,
}: {
  eyebrow: ReactNode;
  hero: ReactNode;
  ended?: boolean;
  /** The machine whose approval was sent without an answer: it may have joined. */
  unsure?: string;
  onNew: () => void;
  onExit: () => void;
}) {
  return (
    <Ceremony
      phase="idle"
      stepKey="code-over"
      eyebrow={eyebrow}
      hero={hero}
      title={ended ? "代碼已過期" : "代碼不對或已過期"}
      lead={
        unsure
          ? `剛才送出時連線中斷。先到機器列表確認 ${unsure} 是否已加入，沒有再重新執行。`
          : "代碼 10 分鐘內有效。在機器上再執行一次，取得新的代碼。"
      }
      action={{ label: "輸入新的代碼", onClick: onNew }}
      exit={onExit}
      closeLabel="取消"
    >
      <div className="mx-auto w-full max-w-sm text-left">
        <Terminal lines={[cliCommands.addHere]} copy={cliCommands.addHere} />
      </div>
    </Ceremony>
  );
}

/**
 * The machine answered. Nobody can connect to it yet, so the next step is deciding who may; left
 * for later, its 概覽 says the same.
 */
function Joined({
  machine,
  eyebrow,
  hero,
  decide,
  onOpen,
  onLeave,
}: {
  machine: MachineDetail;
  eyebrow: ReactNode;
  hero: ReactNode;
  decide: boolean;
  onOpen: () => void;
  onLeave: () => void;
}) {
  const access = useFirstAccess(machine);
  const next = decide && canSignMesh(machine) && !access.decided;
  const title = `${machine.name} 已加入`;
  return (
    <>
      {next ? (
        <Ceremony
          phase="idle"
          stepKey="joined"
          eyebrow={eyebrow}
          hero={hero}
          title={title}
          lead="還沒有人能連到這台機器。"
          action={{ label: "決定誰可以連線", onClick: access.start }}
          exit={onOpen}
          closeLabel="稍後再說"
        />
      ) : (
        <Ceremony
          phase="done"
          stepKey="done"
          eyebrow={eyebrow}
          title={title}
          done={{
            title,
            line: !access.decided
              ? "機器已上線。"
              : access.open
                ? "你允許的對象可以連線了。"
                : "目前不允許任何人連線。",
            quiet: [{ label: `前往 ${machine.name}`, onClick: onOpen }],
            onDone: onLeave,
          }}
        />
      )}
      {decide && access.element}
    </>
  );
}

/** 簽署者 of a lab machine: how many, and every name one press away, however many there are. */
function SignerNames({ signers }: { signers: Signer[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mx-auto w-full text-left">
      <Section
        caption="簽署者"
        info={
          <>
            這台機器只接受簽署者的 Passkey 簽署的變更。簽署後終端機會顯示同樣的 6 個字，用來確認。{" "}
            <DocLink topic="connect-signing" section="signers" variant="info" />
          </>
        }
      >
        <ActionRow
          label={signersLine(signers.length)}
          detail={open ? "收合名單" : "查看名單"}
          onClick={() => setOpen(!open)}
        />
        {open &&
          signers.map((signer) => (
            <ProfileRow
              key={signer.userId}
              avatar={<InitialAvatar name={signer.name || "?"} className="size-8 text-[13px]" />}
              name={signerName(signer)}
              subtitle={signer.username && `@${signer.username}`}
            />
          ))}
      </Section>
    </div>
  );
}

function Confirm({
  preview,
  words,
  broken,
}: {
  preview: EnrollmentPreview;
  words: string[] | null;
  broken: boolean;
}) {
  const facts = [
    { label: "名稱", value: preview.name },
    ...(preview.hostname ? [{ label: "主機名稱", value: preview.hostname }] : []),
    ...(preview.os ? [{ label: "系統", value: preview.os }] : []),
    ...(preview.requestIp ? [{ label: "來源位址", value: preview.requestIp }] : []),
    ...(preview.createdAt
      ? [
          {
            label: "時間",
            value: new Date(preview.createdAt).toLocaleString("zh-TW", { hour12: false }),
          },
        ]
      : []),
  ];
  return (
    <>
      {!broken &&
        (words ? (
          <NamedWords
            name="機器的 6 個字"
            info="由機器的金鑰算出。一樣就代表要加入的是你眼前這台機器。"
            words={words}
          />
        ) : (
          <PendingIndicator pending label="正在計算 6 個字" className="justify-self-center" />
        ))}
      <div className="mx-auto w-full max-w-sm text-left">
        <Section label="要求加入的機器">
          {facts.map((fact) => (
            <ValueRow key={fact.label} label={fact.label} value={fact.value} />
          ))}
        </Section>
      </div>
    </>
  );
}

function Settings({
  preview,
  viewer,
  refreshing,
  defaults,
  onChange,
  onKind,
}: {
  preview: EnrollmentPreview;
  viewer: Viewer;
  refreshing: boolean;
  defaults: Defaults;
  onChange: (value: Defaults) => void;
  onKind: (kind: MachineKind) => void;
}) {
  const set = (patch: Partial<Defaults>) => onChange({ ...defaults, ...patch });
  const lab = preview.kind === "LAB";
  const [chainWords, setChainWords] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void signerChainWords(preview.signers).then((words) => live && setChainWords(words));
    return () => void (live = false);
  }, [preview.signers]);
  const fixed = preview.joinTokenFixesKind;
  return (
    <div className="text-left">
      <Section
        caption="類型"
        footer={
          fixed
            ? "這組代碼來自實驗室加入權杖，類型固定是實驗室機器。"
            : lab
              ? "實驗室機器：目前所有管理員都會成為簽署者。"
              : viewer.isAdmin
                ? "個人機器：只有你可以簽署。也可以改成實驗室機器。"
                : "個人機器：只有你可以簽署。只有管理員可以加入實驗室機器。"
        }
      >
        <FieldRow label="類型">
          <Segmented
            label="機器類型"
            value={preview.kind}
            disabled={fixed || refreshing}
            onChange={onKind}
            options={[
              { value: "PERSONAL", label: "個人機器" },
              { value: "LAB", label: "實驗室機器", disabled: !viewer.isAdmin && !fixed },
            ]}
          />
        </FieldRow>
      </Section>
      {lab && (
        <>
          <div className="mb-6">
            <SignerNames signers={preview.signers} />
          </div>
          {chainWords.length > 0 && (
            <div className="mb-6 grid px-4">
              <OwnerWords kind="LAB" words={chainWords} />
            </div>
          )}
        </>
      )}
      <Section caption="一開始的設定">
        <ToggleRow
          label="SSH"
          info="透過 Connect 加密連線，機器不需公開 IP。"
          checked={defaults.ssh}
          onChange={(value) => set({ ssh: value })}
        />
        <ToggleRow
          label="用 HsuLab 帳號登入"
          info="使用 HsuLab 簽發的 SSH 憑證登入，需另行授權本機帳號。"
          checked={defaults.ssh && defaults.portalCert}
          disabled={!defaults.ssh}
          onChange={(value) => set({ portalCert: value })}
        />
        <ToggleRow
          label="允許管理員連線"
          info="管理員可查看機器狀態。服務的 Mesh 連接埠與 SSH 登入權限需另外設定。"
          checked={defaults.admins}
          onChange={(value) => set({ admins: value })}
        />
        <ToggleRow
          label="自動更新"
          info="閒置 10 分鐘後安裝新版 hsulabd，最晚 24 小時內。"
          checked={defaults.autoUpdate}
          onChange={(value) => set({ autoUpdate: value })}
        />
      </Section>
    </div>
  );
}
