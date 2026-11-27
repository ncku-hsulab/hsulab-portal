import { Fingerprint, KeyRound, Loader2, PencilLine, Plus, Trash2 } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { getPasskeys, renamePasskey, revokePasskey } from "@/api/client";
import type { Passkey } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { DrillList } from "@/components/drill-list";
import { InfoTip } from "@/components/info-tip";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { Field, Group, SaveBar, settingsInput, SubHeader } from "@/components/settings-page";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ViewTransition } from "@/components/view-transition";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { passkeyError, registerPasskey } from "@/features/auth/lib/passkeys";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatDate } from "@/lib/format-date";
import { useNestedPages } from "@/lib/nested-pages";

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
    return section === "name" ? { name: "rename", id } : { name: "passkey", id };
  return { name: "list" };
}
function viewPath(view: View): string {
  if (view.name === "list") return BASE;
  return view.name === "rename" ? `${BASE}/${view.id}/name` : `${BASE}/${view.id}`;
}
const depth = (view: View) => (view.name === "list" ? 0 : view.name === "passkey" ? 1 : 2);

const listClass = "divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card";
function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-14 items-center justify-between gap-4 px-4 py-3 text-[15px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </div>
  );
}

/**
 * The signed-in person's Passkeys: a short list, one page per Passkey (facts, rename, revoke)
 * and a rename page. Adding or revoking asks for re-verification first.
 */
export function PasskeysPage() {
  const [passkeys, reload] = useResource(getPasskeys, ["account", "passkeys"], false, true);
  const { view, go, replace, back } = useNestedPages(parseView, viewPath);
  const reauth = useReauth();
  const [registering, setRegistering] = useState(false);
  const [error, setError] = useState("");
  const [revoking, setRevoking] = useState<Passkey | null>(null);
  const [working, setWorking] = useState(false);

  async function add() {
    if (registering) return;
    setRegistering(true);
    setError("");
    try {
      const created = await reauth(registerPasskey);
      reload();
      // Offer a name straight away, so the new Passkey is recognisable later.
      go({ name: "rename", id: created.id, created: true });
    } catch (failure) {
      if (!(failure instanceof ReauthCancelled)) setError(passkeyError(failure));
    } finally {
      setRegistering(false);
    }
  }

  async function revoke() {
    if (!revoking || working) return;
    setWorking(true);
    try {
      await reauth(() => revokePasskey(revoking.id));
      toast.success("已撤銷，不能再用它登入");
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

  if (passkeys.status !== "ready")
    return (
      <div className="mx-auto w-full max-w-3xl">
        <PageHeader title="Passkey" />
        <DataState
          status={passkeys.status}
          message={passkeys.status === "error" ? passkeys.message : undefined}
          onRetry={reload}
          rows={2}
        />
      </div>
    );
  const items = passkeys.value;
  const passkey = "id" in view ? items.find((item) => item.id === view.id) : undefined;
  const addButton = (
    <Button onClick={() => void add()} disabled={registering} className="rounded-full">
      {registering ? <Loader2 className="animate-spin" /> : <Plus />}
      {registering ? "註冊中…" : "新增"}
    </Button>
  );

  let content: React.ReactNode;
  if ("id" in view && !passkey)
    content = (
      <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
        <p className="mb-5 font-medium">找不到這把 Passkey</p>
        <Button
          variant="outline"
          className="rounded-full"
          onClick={() => replace({ name: "list" })}
        >
          回到 Passkey
        </Button>
      </div>
    );
  else if (view.name === "passkey" && passkey)
    content = (
      <>
        <SubHeader
          back="Passkey"
          onBack={() => back({ name: "list" })}
          title={passkeyTitle(passkey)}
          description={passkey.nickname && passkey.provider ? passkey.provider.name : undefined}
        />
        <Group
          title="資訊"
          info="來源依驗證器註冊時回報的型號辨識，只供辨識，不影響登入權限。「已備份」是保存它的服務（例如 iCloud 鑰匙圈）回報的狀態，與網站或 NAS 的備份無關。"
        >
          <dl className={listClass}>
            <Fact label="類型">
              {passkey.deviceType === "multiDevice" ? "可同步到其他裝置" : "只存在這台裝置"}
            </Fact>
            <Fact label="備份">{passkey.backedUp ? "已備份" : "未回報"}</Fact>
            <Fact label="建立">{formatDate(passkey.createdAt)}</Fact>
            <Fact label="上次使用">
              {passkey.lastUsedAt ? formatDate(passkey.lastUsedAt) : "尚未用來登入"}
            </Fact>
          </dl>
        </Group>
        <Group title="設定">
          <DrillList
            label="Passkey 設定"
            onOpen={() => go({ name: "rename", id: passkey.id })}
            items={[
              {
                href: viewPath({ name: "rename", id: passkey.id }),
                icon: PencilLine,
                title: "名稱",
                summary: passkey.nickname ?? "未命名",
                tone: passkey.nickname ? "default" : "muted",
              },
            ]}
          />
        </Group>
        <Group>
          <Button
            variant="ghost"
            className="w-full justify-start rounded-2xl px-4 text-destructive hover:bg-destructive/10 hover:text-destructive"
            onClick={() => setRevoking(passkey)}
          >
            <Trash2 />
            撤銷這把 Passkey
          </Button>
        </Group>
      </>
    );
  else if (view.name === "rename" && passkey)
    content = (
      <RenameView
        key={passkey.id}
        passkey={passkey}
        created={Boolean(view.created)}
        back={() => back({ name: "passkey", id: passkey.id })}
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
        <PageHeader
          title={
            <>
              Passkey
              <InfoTip label="Passkey" className="ml-1.5 -translate-y-0.5">
                以裝置解鎖或安全金鑰登入，不必輸入驗證碼。撤銷 Passkey
                不會結束已建立的登入，需要時到「登入裝置」登出。
              </InfoTip>
            </>
          }
          actions={items.length > 0 ? addButton : undefined}
        />
        {error && (
          <Notice tone="error" className="mb-4">
            {error}
          </Notice>
        )}
        {items.length === 0 ? (
          <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-12 text-center">
            <span className="mb-3 grid size-12 place-items-center rounded-full bg-muted">
              <Fingerprint className="size-6" aria-hidden />
            </span>
            <p className="font-medium">尚未註冊 Passkey</p>
            <p className="mt-1 mb-5 text-sm text-muted-foreground">用指紋、臉部或裝置密碼登入</p>
            {addButton}
          </div>
        ) : (
          <DrillList
            label="Passkey"
            onOpen={(href) => go({ name: "passkey", id: href.split("/").at(-1)! })}
            items={items.map((item) => ({
              href: viewPath({ name: "passkey", id: item.id }),
              icon: KeyRound,
              title: passkeyTitle(item),
              summary: [
                item.deviceType === "multiDevice" ? "可同步" : "單一裝置",
                item.lastUsedAt ? `上次使用 ${formatDate(item.lastUsedAt)}` : "尚未使用",
              ].join(" · "),
            }))}
          />
        )}
      </>
    );

  return (
    <>
      <ViewTransition viewKey={viewPath(view)} depth={depth(view)} className="max-w-3xl">
        {content}
      </ViewTransition>
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(open) => !open && setRevoking(null)}
        destructive
        busy={working}
        onConfirm={() => void revoke()}
        title={revoking ? `撤銷「${passkeyTitle(revoking)}」？` : "撤銷這把 Passkey？"}
        description="之後不能再用它登入，目前已登入的裝置不受影響。"
        confirmLabel="撤銷 Passkey"
      />
    </>
  );
}

function RenameView({
  passkey,
  created,
  back,
  onSave,
}: {
  passkey: Passkey;
  created: boolean;
  back: () => void;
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
      <SubHeader
        back={passkeyTitle(passkey)}
        onBack={back}
        title={created ? "幫它取個名字" : "名稱"}
        info="只給你自己辨識用，例如「工作筆電」或「iPhone」。留空會改用來源名稱。"
      />
      <Field id="passkey-name" label="名稱">
        <Input
          id="passkey-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder={passkey.provider?.name ?? "例如：iPhone"}
          autoComplete="off"
          className={settingsInput}
        />
      </Field>
      {tooLong && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          最多 {NICKNAME_MAX} 個字
        </p>
      )}
      <SaveBar
        label={created && !changed ? "略過" : "儲存"}
        busy={busy}
        disabled={tooLong || (!created && !changed)}
        error={error}
      />
    </form>
  );
}
