import { PasskeyIcon } from "@/components/passkey-icon";
import { Globe, Laptop, Server, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { getPasskeys } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { EditSheet } from "@/components/edit-sheet";
import { DataState } from "@/components/page-layout";
import { TabIntro } from "@/components/tab-intro";
import { ChoiceList, Group, SwitchRow } from "@/components/settings-page";
import { Segmented } from "@/components/segmented";
import { Button } from "@/components/ui/button";
import { ReauthCancelled } from "@/features/account/reauth/reauth-context";
import { useReauth } from "@/features/account/reauth/reauth-context";
import { ViewTransition } from "@/components/view-transition";
import { useResource } from "@/hooks/use-resource";
import { useNestedPages } from "@/lib/nested-pages";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";
import {
  addDeviceKey,
  createChainRoot,
  createPendingPasskeyLink,
  resetChain,
  revokeSessionKey,
  getDeviceChain,
  getKeyGrants,
  getPasskeyLinkDraft,
  getRevokePreview,
  revokeDeviceKey,
  type PasskeyToLink,
} from "../api/client";
import type { DeviceKey } from "../api/types";
import { ConnectUnavailable } from "../connect-gate";
import { grantWordsFor, left } from "../lib/format";
import { useConnect, useConnectRefresh } from "../lib/query";
import { CeremonyOverlay } from "../lib/ceremony";
import { Ceremony, FlowHero, type StagePhase } from "../lib/ceremony-stage";
import { SignStage } from "../signing/sign-stage";
import { Quiet, Terminal, code } from "../lib/ui";
import { chainPasskeys, portalChainPasskeys } from "../signing/ceremony";
import type { Review } from "../signing/describe";
import { chainRootDocument, LINK_TYPE, openSignable, signingInput } from "../signing/document";
import { SigningSheet } from "../signing/signing-sheet";
import { DeviceLinkByKey, DeviceLinkPage } from "./device-link-page";
import { forgetSessionKey } from "../session/binding";

export { linkablePasskey } from "./chain-bootstrap";
import { addPasskeyTitle, linkablePasskey, signingPasskeys } from "./chain-bootstrap";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";

type SigningView =
  | { name: "list" }
  | { name: "link"; code: string }
  | { name: "link-key"; key: string };
const BASE = "/security/signing";
const KEY_ID = /^sha256:[0-9a-f]{64}$/;
const parseSigningView = (pathname: string): SigningView => {
  const match = pathname.match(/^\/security\/signing\/link\/([A-Za-z0-9-]{1,16})\/?$/);
  if (match) return { name: "link", code: match[1]! };
  const key = new URLSearchParams(window.location.search).get("key") ?? "";
  if (/^\/security\/signing\/link\/?$/.test(pathname) && KEY_ID.test(key))
    return { name: "link-key", key };
  return { name: "list" };
};
const signingPath = (view: SigningView) =>
  view.name === "link"
    ? `${BASE}/link/${view.code}`
    : view.name === "link-key"
      ? `${BASE}/link?key=${encodeURIComponent(view.key)}`
      : BASE;

/**
 * 帳號安全 › 簽名裝置; the pending-link page `/security/signing/link/<code>` that
 * `hsulab device link` opens (PK-1); and `/security/signing/link?key=<keyId>`, where the tab
 * that approved a CLI sign-in goes on to add that computer (signing UX, 2026-12-03).
 */
export function SigningDevicesPage() {
  const { view, go, back, replace } = useNestedPages(parseSigningView, signingPath);
  return (
    <ViewTransition viewKey={signingPath(view)} depth={view.name === "list" ? 0 : 1}>
      {view.name === "link" ? (
        <DeviceLinkPage code={view.code} onBack={() => back({ name: "list" })} />
      ) : view.name === "link-key" ? (
        <DeviceLinkByKey
          keyId={view.key}
          onFound={(code) => replace({ name: "link", code })}
          onBack={() => back({ name: "list" })}
        />
      ) : (
        <SigningDevicesList onOpenCode={(code) => go({ name: "link", code })} />
      )}
    </ViewTransition>
  );
}

/**
 * The keys in the person's signer chain, in chain order (proposal §2.11). Shown once a chain
 * exists (D7); removing a key reduces access, so it needs no signature. With no chain and a
 * Portal passkey, the passkey can root the chain here (「有 passkey 就用」).
 */
function SigningDevicesList({ onOpenCode }: { onOpenCode: (code: string) => void }) {
  const [chain, reload] = useConnect(["device-keys"], (signal) => getDeviceChain(signal));
  const [passkeys, reloadPasskeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [removing, setRemoving] = useState<DeviceKey | null>(null);
  const [linking, setLinking] = useState<PasskeyToLink | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [rooting, setRooting] = useState(false);
  const [rootChoice, setRootChoice] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);
  const reauth = useReauth();
  const refresh = useConnectRefresh();

  if (chain.status === "error" && chain.unreachable) return <ConnectUnavailable onRetry={reload} />;
  const keys = chain.status === "ready" ? chain.value.keys.filter((key) => !key.revokedAt) : [];
  const signers = keys.filter((key) => key.kind !== "MACHINE");
  const machines = keys.filter((key) => key.kind === "MACHINE");
  const byId = new Map(keys.map((key) => [key.id, key]));
  const linked = new Set(signers.map((key) => key.credentialId).filter(Boolean));
  // Only Passkeys Connect can verify are offered as a signer or a chain root.
  const allPasskeys = passkeys.status === "ready" ? passkeys.value : [];
  const portalPasskeys = signingPasskeys(allPasskeys);
  const joinable = portalPasskeys
    .map(linkablePasskey)
    .filter((passkey) => !linked.has(passkey.credentialId));
  // A chain started by the CLI has no Passkey to sign with here: a computer in it approves the
  // Passkey instead (`hsulab device approve`, signing UX 2026-12-03).
  const chainHasPasskey = signers.some((key) => key.kind === "PASSKEY");
  const join = (passkey: PasskeyToLink) => {
    if (chainHasPasskey) return setLinking(passkey);
    setAsking(passkey.credentialId);
    createPendingPasskeyLink(passkey)
      .then((created) => onOpenCode(created.code))
      .catch((failure: unknown) => toast.error(errorMessage(failure, "暫時無法建立代碼。")))
      .finally(() => setAsking(null));
  };
  // The passkey that roots a new chain: the one picked, else the most recently used.
  const rootPasskey =
    portalPasskeys.find((passkey) => passkey.id === rootChoice) ??
    [...portalPasskeys].sort((a, b) =>
      (b.lastUsedAt ?? b.createdAt).localeCompare(a.lastUsedAt ?? a.createdAt),
    )[0];

  return (
    <>
      <TabIntro>
        可以為 HsuLab Connect 的機器簽署變更的電腦與 Passkey。入口不能自己加入裝置。
      </TabIntro>
      {chain.status !== "ready" ? (
        <DataState
          status={chain.status}
          message={chain.status === "error" ? chain.message : undefined}
          onRetry={reload}
        />
      ) : signers.length === 0 && passkeys.status === "ready" && rootPasskey ? (
        <CreateChain
          passkeys={portalPasskeys}
          value={rootPasskey.id}
          onChange={setRootChoice}
          onCreate={() => setRooting(true)}
        />
      ) : signers.length === 0 && allPasskeys.length > 0 ? (
        <Quiet
          title={addPasskeyTitle(allPasskeys.length)}
          action={
            <Button
              className="h-11 rounded-full"
              onClick={() =>
                void reauth(registerPasskey)
                  .then(() => reloadPasskeys())
                  .catch((failure: unknown) => {
                    if (!(failure instanceof ReauthCancelled)) toast.error(passkeyError(failure));
                  })
              }
            >
              <PasskeyIcon aria-hidden />
              新增 Passkey
            </Button>
          }
        >
          {allPasskeys.length === 1 ? "它" : "它們"}用的簽章方式 HsuLab Connect
          無法驗證。新增一把後，就能用它建立簽名鏈。
        </Quiet>
      ) : signers.length === 0 ? (
        <Quiet title="還沒有簽名裝置">
          第一次在電腦上執行 <code className={code}>hsulab auth login</code> 時會自動建立。
        </Quiet>
      ) : (
        <>
          <Group title="簽名裝置">
            <ul className="-mx-4 divide-y divide-border sm:mx-0">
              {[...signers]
                .sort((a, b) => a.chainSeq - b.chainSeq)
                .map((key) => {
                  const Icon = key.kind === "PASSKEY" ? PasskeyIcon : Laptop;
                  const signer = key.signedById ? byId.get(key.signedById) : undefined;
                  return (
                    <li key={key.id} className="flex items-center gap-4 px-4 py-3.5 sm:px-1">
                      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-muted text-foreground/80">
                        <Icon className="size-5" aria-hidden />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-[15px] font-medium">{key.label}</p>
                        <p className="mt-0.5 text-[13px] text-muted-foreground">
                          {key.chainSeq === 0
                            ? `第一把 · ${formatShortDate(key.createdAt)} 加入`
                            : `${formatShortDate(key.createdAt)} 加入${signer ? ` · 由 ${signer.label} 核准` : ""}`}
                        </p>
                      </div>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="rounded-full text-muted-foreground hover:text-destructive"
                        aria-label={`移除 ${key.label}`}
                        onClick={() => setRemoving(key)}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    </li>
                  );
                })}
            </ul>
          </Group>
          {machines.length > 0 && (
            <Group
              title="機器金鑰"
              info="加入機器時連到你的簽名裝置，讓機器上的 hsulab 可以代你轉發。它們不能簽署。"
            >
              <ul className="-mx-4 divide-y divide-border sm:mx-0">
                {machines.map((key) => (
                  <li key={key.id} className="flex min-h-14 items-center gap-4 px-4 py-2.5 sm:px-1">
                    <Server className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 text-[15px]">{key.label}</span>
                    <span className="text-[13px] text-muted-foreground">
                      {formatShortDate(key.createdAt)}
                    </span>
                  </li>
                ))}
              </ul>
            </Group>
          )}
          {chain.value.sessionKeys.length > 0 && (
            <Group
              title="瀏覽器"
              info="用 Passkey 登入的瀏覽器，在登入期間可以直接簽署，每次簽署都會通知你。授予 SSH 或管理權限只在登入後 10 分鐘內可以。登出或移除即失效。"
            >
              <ul className="-mx-4 divide-y divide-border sm:mx-0">
                {chain.value.sessionKeys.map((key) => (
                  <li key={key.id} className="flex min-h-16 items-center gap-4 px-4 py-3 sm:px-1">
                    <Globe className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                    <div className="min-w-0 flex-1">
                      <p className="text-[15px] font-medium">{key.label}</p>
                      <p className="mt-0.5 text-[13px] text-muted-foreground">
                        {[
                          key.current ? "這個瀏覽器" : null,
                          key.lastUsedAt
                            ? `上次簽署 ${formatShortDate(key.lastUsedAt)}`
                            : `${formatShortDate(key.issuedAt)} 登入`,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="rounded-full text-muted-foreground hover:text-destructive"
                      aria-label={`移除 ${key.label}`}
                      onClick={() =>
                        void revokeSessionKey(key.id)
                          .then(async () => {
                            // This browser's own key: it is gone here too; the next sign-in makes a new one.
                            if (key.current) await forgetSessionKey();
                            toast.success(`${key.label} 不能再簽署`);
                            void refresh();
                          })
                          .catch((failure: unknown) =>
                            toast.error(errorMessage(failure, "暫時無法移除。")),
                          )
                      }
                    >
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </li>
                ))}
              </ul>
            </Group>
          )}
          {joinable.length > 0 && (
            <Group title="可加入的 Passkey">
              <ul className="-mx-4 divide-y divide-border sm:mx-0">
                {joinable.map((passkey) => (
                  <li
                    key={passkey.credentialId}
                    className="flex min-h-16 items-center gap-4 px-4 py-3 sm:px-1"
                  >
                    <PasskeyIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1 text-[15px]">{passkey.label}</span>
                    <Button
                      variant="outline"
                      className="h-9 rounded-full"
                      disabled={asking !== null}
                      onClick={() => join(passkey)}
                    >
                      {asking === passkey.credentialId ? "請稍候…" : "加入簽名裝置"}
                    </Button>
                  </li>
                ))}
              </ul>
            </Group>
          )}
          <Group title="重設">
            {
              <div className="flex flex-wrap items-center gap-3 px-1">
                <p className="min-w-0 flex-1 text-[13.5px] text-pretty text-muted-foreground">
                  所有裝置與 Passkey 都遺失時使用。分享給你的存取需要重新核准。
                </p>
                <Button
                  variant="ghost"
                  className="h-10 rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                  onClick={() => setResetting(true)}
                >
                  重設簽名裝置
                </Button>
              </div>
            }
          </Group>
        </>
      )}
      {removing && (
        <RemoveKeySheet
          deviceKey={removing}
          onClose={() => setRemoving(null)}
          onRemoved={() => {
            void refresh();
            setRemoving(null);
          }}
        />
      )}
      <SigningSheet
        open={linking !== null}
        onOpenChange={(open) => !open && setLinking(null)}
        title="加入簽名裝置"
        machine="你的帳號"
        signLabel="簽署並加入"
        doneTitle="已加入簽名裝置"
        link="加入"
        hero={{
          from: { kind: "chain", label: "你的簽名鏈" },
          to: { kind: "passkey", label: linking?.label ?? "Passkey" },
        }}
        prepare={() => async () => {
          const passkey = linking!;
          const [draft, current] = await Promise.all([
            getPasskeyLinkDraft(passkey),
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
              sentence: [{ text: `加入「${passkey.label}」` }],
              note: "加入後，它也能開放你的機器給別人。",
              rows: [],
              also: [],
              risks: [],
              from: 0,
              to: 0,
            },
          };
        }}
        submit={async (envelope) => {
          await addDeviceKey(linking!, envelope);
        }}
        onDone={() => void refresh()}
      />
      {rootPasskey && chain.status === "ready" && (
        <SigningSheet
          open={rooting}
          onOpenChange={setRooting}
          title="建立簽名鏈"
          machine="你的帳號"
          signLabel="用 Passkey 簽署並建立"
          doneTitle="已建立簽名鏈"
          needsChain={false}
          link="建立"
          hero={{
            from: { kind: "passkey", label: linkablePasskey(rootPasskey).label },
            to: { kind: "chain", label: "你的簽名鏈" },
          }}
          prepare={() => async () => {
            const passkey = linkablePasskey(rootPasskey);
            const document = chainRootDocument(chain.value.userId, passkey);
            const [input, signers] = await Promise.all([
              signingInput(document),
              portalChainPasskeys([rootPasskey]),
            ]);
            return { input, chain: signers, review: describeChainRoot() };
          }}
          submit={async (envelope) => {
            await createChainRoot(envelope);
          }}
          onDone={() => void refresh()}
        />
      )}
      {resetting && chain.status === "ready" && (
        <ResetCeremony
          userId={chain.value.userId}
          passkey={rootPasskey}
          onClose={() => setResetting(false)}
          onReset={() => void refresh()}
          removed={[
            `目前的 ${signers.length} 把簽名裝置${machines.length ? `與 ${machines.length} 個機器金鑰` : ""}`,
            "它們簽署或綁定的存取，分享給你的需要重新核准",
          ]}
          kept={[
            "你的入口帳號、Passkey 與登入方式",
            "你的機器：在每台機器上執行 sudo hsulab machine reset-lock，換成新的簽署者",
          ]}
        />
      )}
    </>
  );
}

/** The review of a chain root: one passkey, first in the chain. */
export function describeChainRoot(): Review {
  return {
    sentence: [{ text: "建立簽名鏈" }],
    note: "之後加入電腦或新裝置時，用這把 Passkey 核准。",
    rows: [],
    also: [],
    risks: [],
    from: 0,
    to: 0,
  };
}

/** No chain yet, and a Portal passkey: offer to root the chain with it (PK-1, user rule). */
function CreateChain({
  passkeys,
  value,
  onChange,
  onCreate,
}: {
  passkeys: Passkey[];
  value: string;
  onChange: (id: string) => void;
  onCreate: () => void;
}) {
  return (
    <section aria-labelledby="create-chain" className="grid max-w-xl gap-4 py-4">
      <h2 id="create-chain" className="text-[17px] font-semibold">
        建立簽名鏈
      </h2>
      <p className="text-[14px] text-pretty text-muted-foreground">
        簽名鏈讓你能為 HsuLab Connect 的機器簽署變更，並核准新電腦加入。用一把 Passkey
        建立，之後在電腦上執行 <code className={code}>hsulab auth login</code> 就會加入同一條鏈。
      </p>
      {passkeys.length > 1 && (
        <ChoiceList
          name="chain-root"
          value={value}
          onChange={onChange}
          options={passkeys.map((passkey) => ({
            value: passkey.id,
            label: linkablePasskey(passkey).label,
            hint: passkey.lastUsedAt
              ? `上次使用 ${formatShortDate(passkey.lastUsedAt)}`
              : `${formatShortDate(passkey.createdAt)} 新增`,
            icon: PasskeyIcon,
          }))}
        />
      )}
      <Button className="h-11 justify-self-start rounded-full" onClick={onCreate}>
        <PasskeyIcon aria-hidden />
        {passkeys.length > 1
          ? "用這把建立簽名鏈"
          : `用「${linkablePasskey(passkeys[0]!).label}」建立簽名鏈`}
      </Button>
    </section>
  );
}

/**
 * 重設簽名裝置 as a ceremony: what goes and what stays, then one step that resets. With a Passkey
 * that can sign, that step is the Passkey itself: it signs the new chain root, and its fresh
 * signature is the recent check (no separate 確認是你本人). Without one, the reset runs on a
 * computer with `hsulab device reset`, which signs in again there when needed.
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
      from={{ kind: "chain", label: "目前的簽名鏈" }}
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
          eyebrow="簽名裝置"
          machine="你的帳號"
          hero={hero}
          title="用 Passkey 重設"
          lead="這把 Passkey 會成為新簽名鏈的第一把。"
          actionLabel="用 Passkey 重設"
          doneTitle="已重設簽名裝置"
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
          eyebrow="簽名裝置"
          hero={hero()}
          title="重設你的簽名裝置"
          lead="所有裝置都遺失時才使用。重設後無法復原。"
          action={{
            label: "繼續",
            tone: "destructive",
            onClick: () => setStage(passkey ? "sign" : "terminal"),
          }}
          quiet={[{ label: "取消", onClick: exit }]}
          done={{
            title: "在電腦上完成重設",
            line: "執行下面的指令，這台電腦會成為新簽名鏈的第一把。",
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
 * Remove a key: why, then what it approved and what it signed or is bound to. 遺失或被盜 turns
 * both cascades on by default (rev. 3, S0b follow-ups).
 */
function RemoveKeySheet({
  deviceKey,
  onClose,
  onRemoved,
}: {
  deviceKey: DeviceKey;
  onClose: () => void;
  onRemoved: () => void;
}) {
  const [reason, setReason] = useState<Reason>("replace");
  const [revokeGrants, setRevokeGrants] = useState(false);
  const [removeApproved, setRemoveApproved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [grants] = useConnect(["key-grants", deviceKey.id], (signal) =>
    getKeyGrants(deviceKey.id, signal),
  );
  const [preview] = useConnect(["revoke-preview", deviceKey.id], (signal) =>
    getRevokePreview(deviceKey.id, signal),
  );
  const approved = preview.status === "ready" ? preview.value.approvedDevices : [];
  return (
    <EditSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={`移除 ${deviceKey.label}`}
      submitLabel="移除"
      busy={busy}
      error={error}
      onSubmit={() => {
        setBusy(true);
        setError("");
        revokeDeviceKey(deviceKey.id, {
          lost: reason === "lost",
          alsoRemoveApproved: removeApproved,
          alsoRevokeGrants: revokeGrants,
        })
          .then((result) => {
            const more = result.revokedDeviceKeyIds.length - 1;
            toast.success(
              `已移除 ${deviceKey.label}${more > 0 ? ` 與 ${more} 個裝置` : ""}${result.revokedGrants ? `，結束 ${result.revokedGrants} 項存取` : ""}`,
            );
            onRemoved();
          })
          .catch((failure: unknown) => setError(errorMessage(failure, "暫時無法移除。")))
          .finally(() => setBusy(false));
      }}
    >
      <div className="grid gap-6">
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
        {approved.length > 0 && (
          <section aria-label="這把金鑰加入的裝置" className="grid gap-2">
            <h3 className="text-[13px] text-muted-foreground">這把金鑰核准加入的裝置</h3>
            <p className="text-[14px]">{approved.map((key) => key.label).join("、")}</p>
            <div className="-mx-4">
              <SwitchRow
                id="remove-approved"
                title="一併移除它加入的裝置"
                hint="遺失或被盜時建議移除。"
                checked={removeApproved}
                disabled={busy}
                onChange={setRemoveApproved}
              />
            </div>
          </section>
        )}
        <section aria-label="這把金鑰的存取" className="grid gap-2">
          <h3 className="text-[13px] text-muted-foreground">這把金鑰簽署或綁定、仍有效的存取</h3>
          {grants.status !== "ready" ? (
            <DataState
              status={grants.status === "error" ? "error" : "loading"}
              onRetry={() => undefined}
              rows={1}
            />
          ) : grants.value.length === 0 ? (
            <p className="text-[14px]">沒有。</p>
          ) : (
            <ul className="grid gap-1.5 text-[14px]">
              {grants.value.map((grant) => (
                <li key={grant.grantId} className="flex gap-2.5">
                  <span
                    aria-hidden
                    className="mt-[0.6em] size-1.5 shrink-0 rounded-full bg-foreground/40"
                  />
                  <span>
                    {grant.machineName} · {grant.granteeName} · {grantWordsFor(grant.permissions)} ·{" "}
                    {grant.expiresAt ? left(grant.expiresAt) : "永久"}
                    {grant.relation === "bound" && (
                      <span className="text-muted-foreground"> · 綁定這台裝置，一定會結束</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
        {grants.status === "ready" && grants.value.some((grant) => grant.relation === "signed") && (
          <div className="-mx-4">
            <SwitchRow
              id="revoke-signed"
              title="一併撤銷它簽署的存取"
              hint={
                reason === "lost"
                  ? "遺失或被盜時建議撤銷，之後可以用其他裝置重新簽署。"
                  : "換新裝置時可以保留。"
              }
              checked={revokeGrants}
              disabled={busy}
              onChange={setRevokeGrants}
            />
          </div>
        )}
      </div>
    </EditSheet>
  );
}
