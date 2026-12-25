import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import {
  CalendarPlus,
  Clock,
  Cloud,
  KeyRound,
  PencilLine,
  Plus,
  Smartphone,
  Trash2,
} from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { getPasskeys, renamePasskey, revokePasskey } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import {
  ActionRow,
  FieldRow,
  insetControl,
  NavigationRow,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { EmptyState, Notice, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { SaveBar } from "@ncku-hsulab/ui/settings-page";
import { Button } from "@ncku-hsulab/ui/button";
import { Input } from "@ncku-hsulab/ui/input";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatDate, formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import {
  commitRevocation,
  signRevocationDocuments,
  useRevocationPrep,
} from "@/features/connect/signing/revocation";
import {
  LAST_SIGNER_WARNING,
  PASSKEY_STOP_WARNING,
  leavesNoSigner,
  PasskeySigningGroup,
  ResetSigningGroup,
  signerFor,
  useSigningChain,
} from "@/features/connect/signing-devices/signers";
import { ReconfirmList, reconfirmWords } from "@/features/connect/signing-devices/reconfirm-list";
import type { SignedConnection } from "@/features/connect/api/types";
import { useConnectRefresh } from "@/features/connect/lib/query";
import { useRetiredPasskeys } from "@/features/connect/signing-devices/chain-bootstrap";
import { Ceremony, CeremonyOverlay } from "@ncku-hsulab/ui/full-screen";

/** Whether HsuLab Connect can verify this Passkey's signatures (ES256 or EdDSA; Portal's `canSign`). */
const passkeyCanSign = (passkey: Passkey) => passkey.canSign !== false;

/** What to call a Passkey: the owner's name, else its known source, else a neutral label. */
export function passkeyTitle(passkey: Passkey): string {
  return passkey.nickname ?? passkey.provider?.name ?? "未命名的 Passkey";
}

const NICKNAME_MAX = 40;
const BASE = "/security/passkeys";

type View =
  | { name: "list" }
  | { name: "passkey"; id: string }
  | { name: "rename"; id: string; created?: boolean };

function parseView(pathname: string): View {
  const [id, section] = pathname.slice(BASE.length).split("/").filter(Boolean);
  if (id && /^[0-9a-f-]{36}$/.test(id))
    return section === "name"
      ? // `?new=1`: just added, so the page offers 略過 (it survives the section's remount).
        { name: "rename", id, created: new URLSearchParams(window.location.search).has("new") }
      : { name: "passkey", id };
  return { name: "list" };
}
function viewPath(view: View): string {
  if (view.name === "list") return BASE;
  if (view.name === "rename") return `${BASE}/${view.id}/name${view.created ? "?new=1" : ""}`;
  return `${BASE}/${view.id}`;
}
const depth = (view: View) => (view.name === "list" ? 0 : view.name === "passkey" ? 1 : 2);

/**
 * The signed-in person's Passkeys: a short list, one page per Passkey (facts, rename, revoke)
 * and a rename page. Adding or revoking asks for re-verification first.
 */
export function PasskeysPage() {
  const [passkeys, reload] = useResource(getPasskeys, ["account", "passkeys"], false, true);
  const { view, go, replace } = useNestedPages(parseView, viewPath);
  const reauth = useReauth();
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState<Passkey | null>(null);
  const [working, setWorking] = useState(false);
  // A Passkey just added turns signing on when its page opens (the second of two prompts).
  // `?sign=1` (from the terminal's 開啟這把 Passkey 的簽署) does the same for the Passkey shown.
  const [signNext, setSignNext] = useState<string | null>(() =>
    view.name === "passkey" && new URLSearchParams(window.location.search).has("sign")
      ? view.id
      : null,
  );
  // Signing comes with the list: the page waits for Connect's answer (or its absence) too.
  const { chain, settled: signingSettled, up } = useSigningChain();
  // Just added: the success step, which offers 開啟簽署 when this Passkey can sign.
  const [added, setAdded] = useState<Passkey | null>(null);
  const signer = (item: Passkey) =>
    chain.status === "ready" ? signerFor(chain.value, item.credentialId) : undefined;
  const retired = useRetiredPasskeys(
    passkeys.status === "ready" ? passkeys.value : null,
    chain.status === "ready" ? chain.value : null,
  );
  const revokingSigner = revoking ? signer(revoking) : undefined;
  // Revoking a signing Passkey signs its document first; prepared while the sheet is open.
  const revocation = useRevocationPrep(revokingSigner?.id ?? null, {
    lost: false,
    alsoRemoveApproved: false,
    alsoRevokeGrants: false,
  });

  const refreshConnect = useConnectRefresh();

  async function add() {
    if (registering) return;
    setRegistering(true);
    setError("");
    try {
      const created = await reauth(registerPasskey);
      reload();
      setAdded(created);
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) setError(passkeyError(failure));
    } finally {
      setRegistering(false);
    }
  }

  async function revoke() {
    if (!revoking || working) return;
    setWorking(true);
    let connections: SignedConnection[] = [];
    try {
      // Revoking stops its signing too: Connect keeps chain keys apart from Portal's Passkeys.
      if (revokingSigner) {
        const prep = revocation.prep;
        if (!prep) throw new Error("正在準備撤銷內容，請稍候再試。");
        // Signed before any await, so a Passkey prompt opens inside the click.
        const documents = await signRevocationDocuments(prep);
        await commitRevocation(prep, documents);
        connections = prep.connections;
        void refreshConnect();
      }
      await reauth(() => revokePasskey(revoking.id));
      toast.success(revokingSigner ? "已撤銷，不能再用它登入或簽署" : "已撤銷，不能再用它登入", {
        description: reconfirmWords(connections),
      });
      replace({ name: "list" });
      reload();
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled))
        toast.error(errorMessage(failure, "暫時無法撤銷 Passkey。"));
    } finally {
      setRevoking(null);
      setWorking(false);
    }
  }

  const rows = useRememberedCount(
    "passkeys",
    passkeys.status === "ready" ? passkeys.value.length + 1 : undefined,
    2,
  );
  const skeleton = <ListSkeleton variant="navigation" rows={rows} />;
  // Both returns are one PageState, so a placeholder that appeared keeps its minimum and fades.
  if (passkeys.status !== "ready" || !signingSettled)
    return (
      <PageState
        status={passkeys.status === "ready" ? "loading" : passkeys.status}
        message={passkeys.status === "error" ? passkeys.message : undefined}
        onRetry={reload}
        skeleton={skeleton}
      />
    );
  const items = passkeys.value;
  const passkey = "id" in view ? items.find((item) => item.id === view.id) : undefined;
  // 帳號安全 › Passkey › …: the Passkey crumb goes back through history when we came from it.
  const addRow = (
    <ActionRow
      icon={Plus}
      label={registering ? "新增中…" : "新增 Passkey"}
      busy={registering}
      onClick={() => void add()}
    />
  );

  let content: React.ReactNode;
  if ("id" in view && !passkey)
    content = (
      <>
        <PageHeader phoneTitle="bar" title="Passkey" />
        <EmptyState
          title="找不到這把 Passkey，可能已撤銷。"
          action={
            <Button
              variant="outline"
              className="rounded-full"
              onClick={() => replace({ name: "list" })}
            >
              回到 Passkey
            </Button>
          }
        />
      </>
    );
  else if (view.name === "passkey" && passkey)
    content = (
      <>
        <PageHeader
          phoneTitle="bar"
          title={passkeyTitle(passkey)}
          // The provider under the name, unless the name already is it.
          subtitle={
            passkey.nickname && passkey.provider && passkey.provider.name !== passkey.nickname
              ? passkey.provider.name
              : undefined
          }
        />
        <Section caption="資訊" info="備份狀態由保存它的服務（例如 iCloud 鑰匙圈）回報。">
          <ValueRow
            icon={passkey.deviceType === "multiDevice" ? Cloud : Smartphone}
            label="類型"
            value={passkey.deviceType === "multiDevice" ? "可同步" : "只在這台裝置"}
          />
          <ValueRow icon={KeyRound} label="備份" value={passkey.backedUp ? "已備份" : "未回報"} />
          <ValueRow icon={CalendarPlus} label="建立" value={formatDate(passkey.createdAt)} />
          <ValueRow
            icon={Clock}
            label="上次使用"
            value={passkey.lastUsedAt ? formatDate(passkey.lastUsedAt) : "還沒用過"}
          />
        </Section>
        <PasskeySigningGroup
          passkey={passkey}
          autoOpen={signNext === passkey.id}
          onAutoOpened={() => setSignNext(null)}
          onAddPasskey={() => void add()}
        />
        <Section label="名稱">
          <NavigationRow
            icon={PencilLine}
            title="名稱"
            value={passkey.nickname ?? "未命名"}
            tone={passkey.nickname ? "default" : "muted"}
            href={viewPath({ name: "rename", id: passkey.id })}
            onNavigate={() => go({ name: "rename", id: passkey.id })}
          />
        </Section>
        <Section label="撤銷">
          <ActionRow
            icon={Trash2}
            label="撤銷這把 Passkey"
            destructive
            onClick={() => setRevoking(passkey)}
          />
        </Section>
      </>
    );
  else if (view.name === "rename" && passkey)
    content = (
      <RenameView
        key={passkey.id}
        passkey={passkey}
        created={Boolean(view.created)}
        onSave={async (nickname) => {
          await renamePasskey(passkey.id, nickname);
          reload();
          toast.success(nickname ? `已命名為「${nickname}」` : "已清除名稱");
          replace({ name: "passkey", id: passkey.id });
        }}
      />
    );
  else
    content = (
      <>
        {error && (
          <Notice tone="error" className="mb-4">
            {error}
          </Notice>
        )}
        <Section
          label="Passkey"
          footer={items.length > 0 ? undefined : "用 Passkey 登入，不必等驗證碼。"}
        >
          {items.map((item) => (
            <NavigationRow
              key={item.id}
              icon={PasskeyIcon}
              title={passkeyTitle(item)}
              subtitle={[
                !passkeyCanSign(item)
                  ? "只能登入"
                  : signer(item)
                    ? "可簽署"
                    : retired.has(item.credentialId)
                      ? "已停止簽署"
                      : null,
                item.lastUsedAt ? `上次使用 ${formatShortDate(item.lastUsedAt)}` : "還沒用過",
              ]
                .filter(Boolean)
                .join(" · ")}
              href={viewPath({ name: "passkey", id: item.id })}
              onNavigate={() => go({ name: "passkey", id: item.id })}
            />
          ))}
          {addRow}
        </Section>
        <ResetSigningGroup passkeys={items} />
      </>
    );

  return (
    <PageState status="ready" skeleton={skeleton}>
      <ViewTransition viewKey={viewPath(view)} depth={depth(view)}>
        {content}
      </ViewTransition>
      <AddedStep
        passkey={added}
        // Signing can be offered only when this Passkey signs and Connect answers.
        offerSigning={Boolean(added && passkeyCanSign(added) && up)}
        onSign={(passkey) => {
          setAdded(null);
          // Its page opens 開啟簽署 by itself (PasskeySigningGroup's autoOpen).
          setSignNext(passkey.id);
          go({ name: "passkey", id: passkey.id });
        }}
        onLater={(passkey) => {
          setAdded(null);
          // A name now, so the new Passkey is recognisable later.
          go({ name: "rename", id: passkey.id, created: true });
        }}
      />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        destructive
        busy={working}
        onConfirm={() => void revoke()}
        title={revoking ? `撤銷「${passkeyTitle(revoking)}」？` : "撤銷這把 Passkey？"}
        description={
          !revokingSigner
            ? "之後不能再用它登入；已登入的裝置會保持登入。"
            : `之後不能再用它登入或簽署；已登入的裝置會保持登入。${PASSKEY_STOP_WARNING}${
                chain.status === "ready" && leavesNoSigner(chain.value, [revokingSigner.id])
                  ? LAST_SIGNER_WARNING
                  : ""
              }`
        }
        confirmLabel="撤銷 Passkey"
      >
        {revocation.prep && revokingSigner && (
          <ReconfirmList connections={revocation.prep.connections} />
        )}
      </ConfirmDialog>
    </PageState>
  );
}

function RenameView({
  passkey,
  created,
  onSave,
}: {
  passkey: Passkey;
  created: boolean;
  onSave: (nickname: string | null) => Promise<void>;
}) {
  const [name, setName] = useState(passkey.nickname ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const trimmed = name.trim();
  const tooLong = [...trimmed].length > NICKNAME_MAX;
  const changed = trimmed !== (passkey.nickname ?? "");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || tooLong) return;
    setBusy(true);
    setError("");
    try {
      await onSave(trimmed || null);
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法儲存名稱。"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)}>
      <PageHeader
        phoneTitle="bar"
        title={created ? "幫它取個名字" : "名稱"}
        info="留空會用來源名稱。"
      />
      <Section label="名稱">
        <FieldRow
          id="passkey-name"
          label="名稱"
          hint={
            tooLong && (
              <span role="alert" className="text-destructive">
                最多 {NICKNAME_MAX} 個字
              </span>
            )
          }
        >
          <Input
            id="passkey-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={passkey.provider?.name ?? "例如：iPhone"}
            autoComplete="off"
            className={insetControl}
          />
        </FieldRow>
      </Section>
      <SaveBar
        label={created && !changed ? "略過" : "儲存"}
        busy={busy}
        disabled={tooLong || (!created && !changed)}
        error={error}
      />
    </form>
  );
}

/**
 * After adding a Passkey: done, and (when it can sign) 開啟簽署 right away, or 之後再說. Signing
 * is its own step (a chain change asks the Passkey again), so this only offers it.
 */
function AddedStep({
  passkey,
  offerSigning,
  onSign,
  onLater,
}: {
  passkey: Passkey | null;
  offerSigning: boolean;
  onSign: (passkey: Passkey) => void;
  onLater: (passkey: Passkey) => void;
}) {
  // Kept while the overlay fades out, so its text does not empty first.
  const [shown, setShown] = useState(passkey);
  if (passkey && passkey !== shown) setShown(passkey);
  const later = () => shown && onLater(shown);
  return (
    <CeremonyOverlay open={passkey !== null} busy={false} onCancel={later}>
      {shown && (
        <Ceremony
          phase="done"
          title="已新增 Passkey"
          done={
            offerSigning
              ? {
                  title: "已新增 Passkey",
                  line: "開啟簽署後，它也能核准 HsuLab Connect 的變更。",
                  label: "開啟簽署",
                  onDone: () => onSign(shown),
                  quiet: [{ label: "之後再說", onClick: later }],
                }
              : {
                  title: "已新增 Passkey",
                  line: "下次登入就能用它。",
                  onDone: later,
                }
          }
        />
      )}
    </CeremonyOverlay>
  );
}
