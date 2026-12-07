import { useQuery } from "@tanstack/react-query";
import { KeyRound, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CheckRows, ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import {
  ActionRow,
  CopyRow,
  FieldRow,
  insetControl,
  NavigationRow,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { Notice } from "@ncku-hsulab/ui/page-layout";
import { PageState } from "@ncku-hsulab/ui/loading";
import { RowSkeleton } from "@ncku-hsulab/ui/skeleton";
import { ReauthCancelled, useReauth } from "@/features/account/reauth/reauth-context";
import { formatDate } from "@ncku-hsulab/ui/lib/format";
import { errorMessage } from "@/lib/errors";
import {
  createServiceToken,
  loadServiceTokens,
  revokePreviousServiceToken,
  revokeServiceToken,
  rotateServiceToken,
  type AccessToken,
} from "../access-client";
import type { AppRoute } from "../client";
import { RotationSection } from "@/features/access-tokens/rotation";
import { ROTATION_OVERLAP_HOURS } from "@/features/access-tokens/rotation-model";

const scopeLabel = { GATEWAY: "經由閘道呼叫", DIRECTORY: "讀取使用者" } as const;
const lifetimes = [
  { value: "90", label: "90 天" },
  { value: "365", label: "1 年" },
  { value: "never", label: "永不過期" },
] as const;

const failure = (error: unknown, fallback: string) =>
  error instanceof ReauthCancelled ? null : errorMessage(error, fallback);

/**
 * 服務權杖 of a route: tokens for the app's own servers. GATEWAY calls the app through the
 * gateway; DIRECTORY reads who may use it (the app directory API). Secrets show once.
 */
export function ServiceTokensPage({ route }: { route: AppRoute }) {
  const guard = useReauth();
  const query = useQuery({
    queryKey: ["route-service-tokens", route.id],
    queryFn: ({ signal }) => loadServiceTokens(route.id, signal),
  });
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<AccessToken | null>(null);
  const [secret, setSecret] = useState<{ token: string; name: string } | null>(null);
  const active = (query.data ?? []).filter((token) => !token.revokedAt);
  return (
    <>
      <Section
        caption="服務權杖"
        info="給應用自己的伺服器用：經由閘道呼叫這個應用，或用目錄 API 讀取誰能使用它。只綁定這條路由。"
      >
        <PageState
          status={query.isPending ? "loading" : query.isError ? "error" : "ready"}
          message={query.isError ? errorMessage(query.error, "目前無法讀取權杖。") : undefined}
          onRetry={() => void query.refetch()}
          skeleton={<RowSkeleton leading="icon" detail />}
        >
          {active.map((token) => (
            <NavigationRow
              key={token.id}
              icon={KeyRound}
              title={token.name}
              subtitle={[
                token.scopes.map((scope) => scopeLabel[scope]).join("、"),
                token.lastUsedAt ? `上次使用 ${formatDate(token.lastUsedAt)}` : "尚未使用",
                token.previousValidUntil ? "輪替中" : null,
              ]
                .filter(Boolean)
                .join(" · ")}
              onClick={() => setOpen(token)}
            />
          ))}
        </PageState>
        <ActionRow icon={Plus} label="新增服務權杖" onClick={() => setCreating(true)} />
      </Section>
      {secret && (
        <>
          <Notice tone="warning" className="mb-3">
            「{secret.name}」的權杖只會顯示這一次，請現在複製保存。
          </Notice>
          <Section label="新的權杖">
            <CopyRow label="權杖" value={secret.token} />
          </Section>
        </>
      )}
      {creating && (
        <NewTokenSheet
          onClose={() => setCreating(false)}
          onCreate={async (input) => {
            try {
              const created = await guard(() => createServiceToken(route.id, input));
              setSecret({ token: created.token, name: created.item.name });
              setCreating(false);
              void query.refetch();
              return null;
            } catch (error) {
              return failure(error, "暫時無法建立權杖。");
            }
          }}
        />
      )}
      {open && (
        <TokenSheet
          token={open}
          onClose={() => setOpen(null)}
          onRotate={async () => {
            try {
              const rotated = await guard(() =>
                rotateServiceToken(route.id, open.id, ROTATION_OVERLAP_HOURS),
              );
              setSecret({ token: rotated.token, name: rotated.item.name });
              setOpen(null);
              void query.refetch();
            } catch (error) {
              const message = failure(error, "暫時無法輪替。");
              if (message) toast.error(message);
            }
          }}
          onRevokePrevious={async () => {
            try {
              setOpen(await revokePreviousServiceToken(route.id, open.id));
              toast.success("已撤銷舊密鑰，約一秒內在閘道失效");
              void query.refetch();
              return true;
            } catch (error) {
              toast.error(errorMessage(error, "暫時無法撤銷舊密鑰。"));
              return false;
            }
          }}
          onRevoke={async () => {
            try {
              await revokeServiceToken(route.id, open.id);
              toast.success(`已撤銷「${open.name}」`);
              setOpen(null);
              void query.refetch();
            } catch (error) {
              toast.error(errorMessage(error, "暫時無法撤銷。"));
            }
          }}
        />
      )}
    </>
  );
}

function NewTokenSheet({
  onClose,
  onCreate,
}: {
  onClose: () => void;
  onCreate: (input: {
    name: string;
    scopes: ("GATEWAY" | "DIRECTORY")[];
    expiresAt: string | null;
    rateLimit: null;
    directoryRateLimit: null;
  }) => Promise<string | null>;
}) {
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["DIRECTORY"]);
  const [lifetime, setLifetime] = useState<(typeof lifetimes)[number]["value"]>("365");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <EditSheet
      open
      onOpenChange={(value) => !value && onClose()}
      title="新增服務權杖"
      submitLabel="建立"
      busy={busy}
      disabled={!name.trim() || scopes.length === 0}
      error={error}
      onSubmit={async () => {
        setBusy(true);
        const message = await onCreate({
          name: name.trim(),
          scopes: scopes as ("GATEWAY" | "DIRECTORY")[],
          expiresAt:
            lifetime === "never"
              ? null
              : new Date(Date.now() + Number(lifetime) * 86_400_000).toISOString(),
          rateLimit: null,
          directoryRateLimit: null,
        });
        setBusy(false);
        if (message) setError(message);
      }}
    >
      <Section label="名稱">
        <FieldRow id="service-token-name" label="名稱">
          <input
            id="service-token-name"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
            placeholder="例如 正式伺服器"
            className={insetControl}
          />
        </FieldRow>
      </Section>
      <Section caption="用途" info="讀取使用者：用目錄 API 查詢誰能使用這個應用。">
        <CheckRows
          options={[
            { key: "DIRECTORY", label: scopeLabel.DIRECTORY },
            { key: "GATEWAY", label: scopeLabel.GATEWAY },
          ]}
          value={scopes}
          onChange={setScopes}
        />
      </Section>
      <Section caption="期限">
        <ChoiceRows
          name="service-token-lifetime"
          value={lifetime}
          onChange={setLifetime}
          options={[...lifetimes]}
        />
      </Section>
    </EditSheet>
  );
}

function TokenSheet({
  token,
  onClose,
  onRotate,
  onRevokePrevious,
  onRevoke,
}: {
  token: AccessToken;
  onClose: () => void;
  onRotate: () => Promise<void>;
  onRevokePrevious: () => Promise<boolean>;
  onRevoke: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    await action();
    setBusy(false);
  };
  return (
    <>
      <EditSheet open onOpenChange={(value) => !value && onClose()} title={token.name}>
        <Section label="權杖">
          <ValueRow label="開頭" value={`${token.prefix}…`} mono />
          <ValueRow
            label="用途"
            value={token.scopes.map((scope) => scopeLabel[scope]).join("、")}
          />
          <ValueRow
            label="到期"
            value={token.expiresAt ? formatDate(token.expiresAt) : "永不過期"}
          />
          <ValueRow
            label="上次使用"
            value={token.lastUsedAt ? formatDate(token.lastUsedAt) : "尚未使用"}
          />
        </Section>
        <RotationSection
          previousValidUntil={token.previousValidUntil}
          onRotate={onRotate}
          onRevokePrevious={onRevokePrevious}
        />
        <Section label="撤銷">
          <ActionRow
            icon={Trash2}
            label="撤銷"
            destructive
            busy={busy}
            onClick={() => setConfirm(true)}
          />
        </Section>
      </EditSheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        destructive
        busy={busy}
        title={`撤銷「${token.name}」？`}
        description="使用它的伺服器會立即失去存取。"
        confirmLabel="撤銷"
        onConfirm={async () => {
          await run(onRevoke);
          setConfirm(false);
        }}
      />
    </>
  );
}
