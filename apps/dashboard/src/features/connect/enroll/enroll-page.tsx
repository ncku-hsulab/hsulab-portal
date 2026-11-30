import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { InitialAvatar } from "@/components/initial-avatar";
import { DataState, Notice } from "@/components/page-layout";
import { Segmented } from "@/components/segmented";
import { Group, SubHeader, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { OtpInput } from "@/features/auth/components/otp-input";
import { approveEnrollment, getDeviceChain, previewEnrollment, setAutoUpdate } from "../api/client";
import type { EnrollmentPreview, MachineKind, Signer } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { Facts } from "../lib/ui";
import { chainPasskeys, chainProofs } from "../signing/ceremony";
import type { Review } from "../signing/describe";
import {
  applyChange,
  chainHead,
  machineLinkDocument,
  openSignable,
  POLICY_TYPE,
  signingInput,
  SigningError,
} from "../signing/document";
import { keyWords, signerChainWords } from "../signing/fingerprint";
import { isObject, type JsonObject } from "../signing/jcs";
import { SigningSheet } from "../signing/signing-sheet";
import { CODE_LENGTH } from "./add-page";

type Defaults = { ssh: boolean; portalCert: boolean; admins: boolean; autoUpdate: boolean };

/** The review of a genesis document (version 1): what the new machine will allow. */
export function describeGenesis(document: JsonObject, name: string, signers: Signer[]): Review {
  const ssh = (document.ssh ?? {}) as JsonObject;
  const admins = (document.adminsAllowed ?? {}) as JsonObject;
  const lab = document.kind === "LAB";
  const names = signers.map((signer) => signer.name || "成員").join("、");
  return {
    sentence: [{ text: `把 ${name} 加入成為${lab ? "實驗室" : "你的個人"}機器。` }],
    rows: [
      { label: "類型", value: lab ? "實驗室機器" : "個人機器" },
      { label: "簽署者", value: names, tone: lab ? "warn" : undefined },
      { label: "SSH", value: ssh.enabled === true ? "開啟" : "關閉" },
      { label: "入口憑證登入", value: ssh.portalCert === true ? "開啟" : "關閉" },
      {
        label: "允許管理員連線",
        value: admins.tunnel === true ? "允許" : "不允許",
        tone: admins.tunnel === true ? "warn" : undefined,
      },
      { label: "分享對象", value: "沒有" },
    ],
    also: [`把 ${name} 的機器金鑰連到你的簽名裝置（讓它可以代你轉發）`],
    risks: [
      ...(lab ? [`實驗室機器：${names} 都可以為 ${name} 簽署變更。`] : []),
      ...(admins.tunnel === true ? [`允許管理員：所有管理員都可以開啟到 ${name} 的轉發。`] : []),
    ],
    from: 0,
    to: 1,
  };
}

/** The genesis draft is what the preview said it is: version 1, this machine, this owner. */
export async function openGenesis(preview: EnrollmentPreview, ownerId: string, kind: MachineKind) {
  const document = await openSignable(preview.genesisDraft, POLICY_TYPE);
  const signers = Array.isArray(document.signers) ? document.signers.filter(isObject) : [];
  const pinned = new Set(signers.map((signer) => `${signer.userId} ${signer.chainRootKeyId}`));
  const shown = new Set(
    preview.signers.map((signer) => `${signer.userId} ${signer.chainRootKeyId}`),
  );
  if (
    document.version !== 1 ||
    document.prevHash !== "" ||
    document.machineId !== preview.machineId ||
    document.ownerUserId !== ownerId ||
    document.kind !== kind ||
    pinned.size !== shown.size ||
    [...pinned].some((line) => !shown.has(line))
  )
    throw new SigningError("draft_rejected", "入口收到的加入內容不一致，已停止。沒有任何變更。");
  return document;
}

const steps = ["code", "confirm", "settings", "done"] as const;
type Step = (typeof steps)[number];
type Finished = { name: string; machineWords: string; chainWords: string; same: boolean };

/** /connect/enroll (method A): approve a machine that showed a code, phone first. */
export function EnrollPage({
  code,
  viewer,
  nav,
}: {
  code: string;
  viewer: Viewer;
  nav: ConnectNav;
}) {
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
  const [signing, setSigning] = useState(false);
  const [finished, setFinished] = useState<Finished | null>(null);
  const refresh = useConnectRefresh();
  const client = useQueryClient();
  const userCode = submitted ? `${submitted.slice(0, 4)}-${submitted.slice(4)}` : "";
  const [preview, retry] = useConnect(
    ["enrollment", userCode, kind ?? "requested"],
    (signal) => previewEnrollment(userCode, kind ?? undefined, signal),
    { enabled: Boolean(userCode) && step !== "done" },
  );
  // The words of the machine key, computed here from the key the machine sent.
  const machineKey = preview.status === "ready" ? preview.value.machineKey : undefined;
  const [machineWords, setMachineWords] = useState<string[] | null>(null);
  useEffect(() => {
    let live = true;
    if (machineKey) void keyWords(machineKey).then((words) => live && setMachineWords(words));
    return () => void (live = false);
  }, [machineKey]);
  const back = () => nav.back({ name: "add" });

  function submit(event: FormEvent) {
    event.preventDefault();
    if (typed.length !== CODE_LENGTH) return;
    setSubmitted(typed);
    setStep("confirm");
  }

  let body: ReactNode;
  if (mismatch)
    body = (
      <Notice tone="warning">已取消。若你沒有在機器上執行加入，可能有人在嘗試冒用你的帳號。</Notice>
    );
  else if (step === "done" && finished) body = <Done finished={finished} nav={nav} />;
  else if (step === "code")
    body = (
      <form onSubmit={submit} className="max-w-md" noValidate>
        <label htmlFor="enroll-code-input" className="mb-2 block text-[13px] text-muted-foreground">
          機器終端機上的代碼
        </label>
        <OtpInput
          id="enroll-code-input"
          value={typed}
          onChange={setTyped}
          length={CODE_LENGTH}
          kind="alphanumeric"
          name="enrollment-code"
          label="8 個英數字的加入代碼"
        />
        <Button
          type="submit"
          className="mt-5 h-11 w-full rounded-full"
          disabled={typed.length !== CODE_LENGTH}
        >
          繼續
        </Button>
      </form>
    );
  else if (preview.status !== "ready")
    body =
      preview.status === "error" && preview.httpStatus === 404 ? (
        <div className="grid gap-4">
          <Notice tone="warning">找不到這組代碼，或已過期。請在機器上重新執行。</Notice>
          <Button
            variant="ghost"
            className="justify-self-start rounded-full"
            onClick={() => {
              setKind(null);
              setStep("code");
            }}
          >
            重新輸入
          </Button>
        </div>
      ) : preview.status === "error" && preview.httpStatus === 403 && kind === "LAB" ? (
        <div className="grid gap-4">
          <Notice tone="warning">只有管理員可以加入實驗室機器。</Notice>
          <Button
            variant="ghost"
            className="justify-self-start rounded-full"
            onClick={() => setKind("PERSONAL")}
          >
            改成個人機器
          </Button>
        </div>
      ) : (
        <DataState
          status={preview.status}
          message={preview.status === "error" ? preview.message : undefined}
          onRetry={retry}
        />
      );
  else if (step === "confirm")
    body = (
      <Confirm
        preview={preview.value}
        words={machineWords}
        onSame={() => setStep("settings")}
        onDifferent={() => setMismatch(true)}
      />
    );
  else
    body = (
      <Settings
        preview={preview.value}
        viewer={viewer}
        refreshing={preview.refreshing}
        defaults={defaults}
        onChange={setDefaults}
        onKind={setKind}
        onSign={() => setSigning(true)}
      />
    );

  const index = steps.indexOf(step);
  const ready = preview.status === "ready" ? preview.value : null;
  return (
    <>
      <SubHeader
        title={step === "done" ? "已加入" : "加入機器"}
        back="加入機器"
        onBack={back}
        description={
          ready && step !== "done"
            ? `代碼 ${userCode}${ready.expiresAt ? ` · ${inTime(ready.expiresAt)}失效` : ""}`
            : undefined
        }
      />
      <ol aria-label="步驟" className="mb-6 flex gap-1.5">
        {steps.map((name, position) => (
          <li
            key={name}
            aria-current={position === index ? "step" : undefined}
            className={`h-1 flex-1 rounded-full ${position <= index ? "bg-primary" : "bg-muted"}`}
          >
            <span className="sr-only">
              第 {position + 1} 步{position === index ? "（目前）" : ""}
            </span>
          </li>
        ))}
      </ol>
      <StepSlide step={mismatch ? "mismatch" : step}>{body}</StepSlide>
      {ready && ready.machineKey && ready.noiseKey && (
        <SigningSheet
          open={signing}
          onOpenChange={setSigning}
          title={`加入 ${ready.name}`}
          machine={ready.name}
          signLabel="用 Passkey 簽署並加入"
          prepare={() => async () => {
            const [base, chain] = await Promise.all([
              openGenesis(ready, viewer.id, ready.kind),
              getDeviceChain(),
            ]);
            let next = applyChange(base, { kind: "set-ssh", enabled: defaults.ssh });
            next = applyChange(next, {
              kind: "set-portal-cert",
              enabled: defaults.ssh && defaults.portalCert,
            });
            next = applyChange(next, {
              kind: "set-admins",
              tunnel: defaults.admins,
              sshAccounts: [],
            });
            const links = chain.keys.flatMap((key) => key.links as { payload: string }[]);
            const head = await chainHead(chain.userId, links);
            const link = await machineLinkDocument(head, {
              name: ready.name,
              publicKey: ready.machineKey!,
              noiseKey: ready.noiseKey!,
            });
            const [input, linkInput, passkeys, chainsFor] = await Promise.all([
              signingInput(next),
              signingInput(link),
              chainPasskeys(chain.keys),
              chainProofs(chain.keys),
            ]);
            return {
              input,
              chain: passkeys,
              chainsFor,
              review: describeGenesis(next, ready.name, ready.signers),
              // One ceremony signs one document: the machine link is the second click.
              more: [{ input: linkInput, label: "簽署機器連結" }],
            };
          }}
          submit={async (genesis, [machineLink]) => {
            const approval = await approveEnrollment(ready.machineId, {
              userCode,
              kind: ready.kind,
              genesisPolicy: genesis,
              machineLink: machineLink!,
            });
            if (!defaults.autoUpdate)
              await setAutoUpdate(approval.machineId, false).catch(() => undefined);
            const local = (await signerChainWords(ready.signers)).join(" ");
            setFinished({
              name: ready.name,
              machineWords: approval.machineWords,
              chainWords: local,
              same:
                local === approval.signerChainWords &&
                approval.machineWords === (machineWords ?? []).join(" "),
            });
          }}
          onDone={() => {
            // The code is used up: its preview would now answer 404.
            client.removeQueries({ queryKey: ["connect", "enrollment"] });
            setStep("done");
            void refresh();
            toast.success(`${ready.name} 已加入`);
          }}
        />
      )}
    </>
  );
}

function StepSlide({ step, children }: { step: string; children: ReactNode }) {
  const reduced = useReducedMotion();
  return (
    <div className="overflow-x-hidden">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={step}
          initial={reduced ? { opacity: 0 } : { opacity: 0, x: 24 }}
          animate={{ opacity: 1, x: 0 }}
          exit={reduced ? { opacity: 0 } : { opacity: 0, x: -24 }}
          transition={{ duration: reduced ? 0.12 : 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          {children}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

/** Six numbered words, large enough to compare with a terminal across a desk. */
export function Words({ words, label }: { words: string[]; label: string }) {
  return (
    <ol aria-label={label} className="grid grid-cols-2 gap-x-6 gap-y-3 text-[20px] sm:grid-cols-3">
      {words.map((word, position) => (
        <li key={position} className="flex items-baseline gap-2">
          <span className="text-[12px] text-muted-foreground tabular-nums">{position + 1}</span>
          <span className="font-mono">{word}</span>
        </li>
      ))}
    </ol>
  );
}

function Confirm({
  preview,
  words,
  onSame,
  onDifferent,
}: {
  preview: EnrollmentPreview;
  words: string[] | null;
  onSame: () => void;
  onDifferent: () => void;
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
    <div className="grid gap-8">
      <Facts items={facts} />
      {!preview.machineKey || !preview.noiseKey ? (
        // TODO(contract): `GET /enrollments/by-code` does not return the machine keys yet, so
        // the words cannot be shown and the MACHINE link (required at approval) cannot be signed.
        <Notice tone="warning">
          HsuLab Connect 還沒有提供這台機器的金鑰，暫時無法在網頁比對與核准。請改用 SSH 加入：
          hsulab machine add --ssh。
        </Notice>
      ) : (
        <section aria-labelledby="enroll-fingerprint" className="grid gap-4">
          <h2 id="enroll-fingerprint" className="text-[15px] font-semibold">
            比對終端機上的 6 個字
          </h2>
          {words ? (
            <Words words={words} label="機器金鑰指紋" />
          ) : (
            <DataState status="loading" rows={1} onRetry={() => undefined} />
          )}
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" className="h-11 rounded-full" onClick={onDifferent}>
          不一樣，取消
        </Button>
        <Button
          className="h-11 min-w-36 rounded-full"
          disabled={!words || !preview.noiseKey}
          onClick={onSame}
        >
          <Check aria-hidden />
          一樣，繼續
        </Button>
      </div>
    </div>
  );
}

function Settings({
  preview,
  viewer,
  refreshing,
  defaults,
  onChange,
  onKind,
  onSign,
}: {
  preview: EnrollmentPreview;
  viewer: Viewer;
  refreshing: boolean;
  defaults: Defaults;
  onChange: (value: Defaults) => void;
  onKind: (kind: MachineKind) => void;
  onSign: () => void;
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
    <div className="grid gap-2">
      <Group title="類型">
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
        <p className="mt-2 px-1 text-[13.5px] text-pretty text-muted-foreground">
          {fixed
            ? "這組代碼來自實驗室加入權杖，類型固定是實驗室機器。"
            : lab
              ? "實驗室機器：目前所有管理員都會成為簽署者。"
              : viewer.isAdmin
                ? "個人機器：只有你可以簽署。也可以改成實驗室機器。"
                : "個人機器：只有你可以簽署。只有管理員可以加入實驗室機器。"}
        </p>
      </Group>
      {lab && (
        <Group title="簽署者">
          <ul className="grid gap-2 px-1">
            {preview.signers.map((signer) => (
              <li key={signer.userId} className="flex items-center gap-3 text-[14px]">
                <InitialAvatar name={signer.name || "?"} className="size-7 text-[12px]" />
                {signer.name || `成員 ${signer.userId.slice(0, 8)}`}
              </li>
            ))}
          </ul>
          <div className="mt-4 grid gap-2 px-1">
            <p className="text-[13px] text-muted-foreground">
              簽署者指紋：終端機在加入後會顯示同樣的 6 個字
            </p>
            {chainWords.length > 0 && <Words words={chainWords} label="簽署者指紋" />}
          </div>
        </Group>
      )}
      <Group title="一開始的設定">
        <div className="-mx-4 sm:mx-0">
          <SwitchRow
            id="enroll-ssh"
            title="SSH"
            hint="透過 HsuLab Connect 連到這台機器的 SSH。"
            checked={defaults.ssh}
            disabled={false}
            onChange={(value) => set({ ssh: value })}
          />
          <SwitchRow
            id="enroll-cert"
            title="入口憑證登入"
            hint="用入口帳號登入 SSH。之後可以再開啟。"
            checked={defaults.ssh && defaults.portalCert}
            disabled={!defaults.ssh}
            onChange={(value) => set({ portalCert: value })}
          />
          <SwitchRow
            id="enroll-admins"
            title="允許管理員連線"
            hint="管理員看得到這台機器的資訊，但預設不能開轉發或 SSH。"
            checked={defaults.admins}
            disabled={false}
            onChange={(value) => set({ admins: value })}
          />
          <SwitchRow
            id="enroll-update"
            title="自動更新"
            hint="沒有連線 10 分鐘後安裝新版 hsulabd，最晚 24 小時。"
            checked={defaults.autoUpdate}
            disabled={false}
            onChange={(value) => set({ autoUpdate: value })}
          />
        </div>
      </Group>
      <Button
        className="mt-2 h-11 justify-self-end rounded-full"
        disabled={refreshing || (lab && !viewer.isAdmin && !fixed)}
        onClick={onSign}
      >
        檢視並簽署
      </Button>
    </div>
  );
}

function Done({ finished, nav }: { finished: Finished; nav: ConnectNav }) {
  return (
    <div className="grid gap-6">
      <p className="text-[17px]">{finished.name} 已加入。</p>
      {!finished.same && (
        <Notice tone="error">
          HsuLab Connect 回報的指紋和這裡算出的不一致。在終端機選「否」，並通知管理員。
        </Notice>
      )}
      <section aria-labelledby="chain-fingerprint" className="grid gap-4">
        <h2 id="chain-fingerprint" className="text-[15px] text-pretty">
          終端機接著會顯示簽署者指紋。和下面相同才在終端機按 Enter：
        </h2>
        <Words words={finished.chainWords.split(" ")} label="簽署者指紋" />
      </section>
      <Button
        className="h-11 justify-self-start rounded-full"
        onClick={() => nav.replace({ name: "machine", machine: finished.name, page: "overview" })}
      >
        前往 {finished.name}
      </Button>
    </div>
  );
}
