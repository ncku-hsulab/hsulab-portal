import { useQueryClient } from "@tanstack/react-query";
import { Check } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { InitialAvatar } from "@/components/initial-avatar";
import { DataState, Notice } from "@/components/page-layout";
import { Segmented } from "@/components/segmented";
import { Group, SwitchRow } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { OtpInput } from "@/features/auth/components/otp-input";
import { approveEnrollment, getDeviceChain, previewEnrollment, setAutoUpdate } from "../api/client";
import type { DeviceChain, EnrollmentPreview, MachineKind, Signer } from "../api/types";
import type { ConnectNav, Viewer } from "../connect-page";
import { inTime } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { CeremonyScreen, ceremonyPrimary, ceremonySecondary, ResultMark } from "../lib/ceremony";
import { Facts, Words } from "../lib/ui";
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

/**
 * The one document a method-A approval signs (T-B5): the server's bundle, checked against the
 * approver's chain, with the person's starting settings applied to the genesis. One Touch ID.
 */
export async function prepareApproval(
  preview: EnrollmentPreview,
  viewer: Pick<Viewer, "id">,
  defaults: Pick<Defaults, "ssh" | "portalCert" | "admins">,
  chain: DeviceChain,
) {
  const links = chain.keys.flatMap((key) => key.links as { payload: string }[]);
  const replayed = await ownerChain(chain.userId, links);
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
  // The words of the machine key, computed here from the key in the approval draft.
  const ready = preview.status === "ready" ? preview.value : null;
  const [machineWords, setMachineWords] = useState<string[] | null>(null);
  const [draftBroken, setDraftBroken] = useState(false);
  useEffect(() => {
    let live = true;
    if (ready)
      void draftMachineKey(ready)
        .then(async (key) => {
          if (!key) throw new Error("no machine key");
          const words = await keyWords(key);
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
  const cancel = { label: "取消", onExit: back };
  const done = (label = "完成", onClick = toList) => (
    <Button className={ceremonyPrimary} onClick={onClick}>
      {label}
    </Button>
  );
  const lab = ready?.kind === "LAB";
  let frame: {
    title: ReactNode;
    lead?: ReactNode;
    body?: ReactNode;
    exit?: { label: string; onExit: () => void };
    actions?: ReactNode;
  };
  if (mismatch)
    frame = {
      title: "已取消，沒有加入",
      lead: "若你沒有在機器上執行加入，可能有人在嘗試冒用你的帳號。",
      actions: done(),
    };
  else if (step === "done" && finished)
    frame = {
      title: (
        <>
          <ResultMark />
          <span className="block">{finished.name} 已加入</span>
        </>
      ),
      lead: "終端機接著會顯示簽署者指紋。和下面相同才在終端機按 Enter。",
      body: <Done finished={finished} />,
      actions: (
        <>
          <Button
            variant="ghost"
            className={ceremonySecondary}
            onClick={() =>
              nav.replace({ name: "machine", machine: finished.name, page: "overview" })
            }
          >
            前往 {finished.name}
          </Button>
          {done()}
        </>
      ),
    };
  else if (step === "code")
    frame = {
      title: "加入機器",
      lead: "輸入機器終端機上顯示的 8 個字代碼。",
      body: (
        <form id="enroll-code" onSubmit={submit} className="max-w-md" noValidate>
          <label
            htmlFor="enroll-code-input"
            className="mb-2 block text-[13px] text-muted-foreground"
          >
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
        </form>
      ),
      exit: cancel,
      actions: (
        <Button
          type="submit"
          form="enroll-code"
          className={ceremonyPrimary}
          disabled={typed.length !== CODE_LENGTH}
        >
          繼續
        </Button>
      ),
    };
  else if (preview.status !== "ready")
    frame =
      preview.status === "error" && preview.httpStatus === 404
        ? {
            title: "找不到這組代碼",
            lead: "代碼可能打錯或已過期。請在機器上重新執行。",
            exit: cancel,
            actions: (
              <Button
                className={ceremonyPrimary}
                onClick={() => {
                  setKind(null);
                  setStep("code");
                }}
              >
                重新輸入
              </Button>
            ),
          }
        : preview.status === "error" && preview.httpStatus === 403 && kind === "LAB"
          ? {
              title: "只有管理員可以加入實驗室機器",
              exit: cancel,
              actions: (
                <Button className={ceremonyPrimary} onClick={() => setKind("PERSONAL")}>
                  改成個人機器
                </Button>
              ),
            }
          : {
              title: "加入機器",
              body: (
                <DataState
                  status={preview.status}
                  message={preview.status === "error" ? preview.message : undefined}
                  onRetry={retry}
                />
              ),
              exit: cancel,
            };
  else if (step === "confirm")
    frame = {
      title: draftBroken ? "加入內容不一致，已停止" : "比對終端機上的 6 個字",
      lead: draftBroken
        ? "入口收到的加入內容和機器的金鑰對不上。沒有任何變更。"
        : `${preview.value.name} 的終端機會顯示同樣的字，一個一個對過再繼續。`,
      body: <Confirm preview={preview.value} words={machineWords} broken={draftBroken} />,
      exit: { label: draftBroken ? "關閉" : "不一樣，取消", onExit: () => setMismatch(true) },
      actions: draftBroken ? undefined : (
        <Button
          className={ceremonyPrimary}
          disabled={!machineWords}
          onClick={() => setStep("settings")}
        >
          <Check aria-hidden />
          一樣，繼續
        </Button>
      ),
    };
  else
    frame = {
      title: `加入 ${preview.value.name}`,
      lead: "選擇類型與一開始的設定，接著用 Passkey 簽署。",
      body: (
        <Settings
          preview={preview.value}
          viewer={viewer}
          refreshing={preview.refreshing}
          defaults={defaults}
          onChange={setDefaults}
          onKind={setKind}
        />
      ),
      exit: cancel,
      actions: (
        <Button
          className={ceremonyPrimary}
          disabled={
            preview.refreshing || (lab && !viewer.isAdmin && !preview.value.joinTokenFixesKind)
          }
          onClick={() => setSigning(true)}
        >
          檢視並簽署
        </Button>
      ),
    };

  const index = steps.indexOf(step);
  return (
    <CeremonyScreen
      motionKey={mismatch ? "mismatch" : step}
      eyebrow={
        <div className="grid gap-3">
          <span>
            加入機器
            {ready && step !== "done" && !mismatch
              ? ` · 代碼 ${userCode}${ready.expiresAt ? ` · ${inTime(ready.expiresAt)}失效` : ""}`
              : ""}
          </span>
          <ol aria-label="步驟" className="flex max-w-48 gap-1.5">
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
        </div>
      }
      title={frame.title}
      lead={frame.lead}
      exit={frame.exit}
      actions={frame.actions}
    >
      {frame.body}
      {ready && machineWords && (
        <SigningSheet
          open={signing}
          onOpenChange={setSigning}
          title={`加入 ${ready.name}`}
          machine={ready.name}
          signLabel="用 Passkey 簽署並加入"
          showResult={false}
          prepare={() => async () => {
            const chain = await getDeviceChain();
            const [{ genesis, input }, passkeys, chains] = await Promise.all([
              prepareApproval(ready, viewer, defaults, chain),
              chainPasskeys(chain.keys),
              ownerChainProof(chain),
            ]);
            return {
              input,
              chain: passkeys,
              chains,
              review: describeGenesis(genesis, ready.name, ready.signers),
            };
          }}
          submit={async (envelope) => {
            const approval = await approveEnrollment(ready.machineId, {
              userCode,
              kind: ready.kind,
              approval: envelope,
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
                approval.machineWords === machineWords.join(" "),
            });
          }}
          onDone={() => {
            // The code is used up: its preview would now answer 404.
            client.removeQueries({ queryKey: ["connect", "enrollment"] });
            setStep("done");
            void refresh();
          }}
        />
      )}
    </CeremonyScreen>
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
          <Words words={words} label="機器金鑰指紋" />
        ) : (
          <DataState status="loading" rows={1} onRetry={() => undefined} />
        ))}
      <Facts items={facts} />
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
    </div>
  );
}

function Done({ finished }: { finished: Finished }) {
  return (
    <>
      {!finished.same && (
        <Notice tone="error">
          HsuLab Connect 回報的指紋和這裡算出的不一致。在終端機選「否」，並通知管理員。
        </Notice>
      )}
      <Words words={finished.chainWords.split(" ")} label="簽署者指紋" />
    </>
  );
}
