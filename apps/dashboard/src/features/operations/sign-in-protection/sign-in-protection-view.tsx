import { useDelayedPending } from "@ncku-hsulab/ui/loading";
import { Globe, Network, Plus, ShieldCheck, Timer, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { DeletionReview } from "@ncku-hsulab/ui/deletion-review";
import { EditSheet } from "@ncku-hsulab/ui/edit-sheet";
import {
  ActionRow,
  FieldRow,
  insetControl,
  Row,
  RowButton,
  Section,
  ValueRow,
} from "@ncku-hsulab/ui/list";
import { PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { ValueText } from "@ncku-hsulab/ui/value-text";
import { StatusText } from "@ncku-hsulab/ui/status-text";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { cn } from "@ncku-hsulab/ui/lib/utils";
import {
  clearSignInBlock,
  loadSignInProtection,
  protectionError,
  trustNetwork,
  untrustNetwork,
  type SignInBlock,
  type SignInProtection,
  type TrustedNetwork,
} from "./client";

const when = (iso: string) =>
  new Date(iso).toLocaleString("zh-TW", {
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
const isActive = (block: SignInBlock, now = Date.now()) =>
  !block.clearedAt && new Date(block.expiresAt).getTime() > now;
const span = (seconds: number) =>
  seconds >= 3600 ? `${seconds / 3600} 小時` : `${Math.round(seconds / 60)} 分鐘`;

/**
 * 系統設定 › 登入防護: who is blocked now (解除, or trust their network), the trusted networks,
 * and the limits behind ⓘ. Blocks end by themselves; this page is for the ones that should not wait.
 */
export function SignInProtectionView() {
  const [resource, reload] = useResource(
    loadSignInProtection,
    ["admin", "sign-in-protection"],
    true,
    true,
  );
  // One PageState for both states: a placeholder that showed keeps its minimum and fades.
  return (
    <PageState
      status={resource.status}
      message={resource.status === "error" ? resource.message : undefined}
      onRetry={reload}
      skeleton={<ListSkeleton variant="value" caption groups={2} rows={3} />}
    >
      {resource.status === "ready" && <Protection data={resource.value} reload={reload} />}
    </PageState>
  );
}

function Protection({ data, reload }: { data: SignInProtection; reload: () => void }) {
  const [open, setOpen] = useState<SignInBlock | null>(null);
  const [clearing, setClearing] = useState(false);
  // 解除 shows its own wait; 加入信任網段 takes no press meanwhile, greyed only past 300 ms.
  const slowClearing = useDelayedPending(clearing);
  const [adding, setAdding] = useState<{ cidr: string; label: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [removing, setRemoving] = useState<TrustedNetwork | null>(null);

  const now = Date.now();
  const active = data.blocks.filter((block) => isActive(block, now));
  const recent = data.blocks.filter((block) => !isActive(block, now)).slice(0, 20);

  async function clear(block: SignInBlock) {
    if (clearing) return;
    setClearing(true);
    try {
      await clearSignInBlock(block.id);
      toast.success(`已解除 ${block.subject}`);
      setOpen(null);
      reload();
    } catch (failure) {
      toast.error(protectionError(failure) ?? errorMessage(failure, "暫時無法解除。"));
    } finally {
      setClearing(false);
    }
  }

  async function add() {
    if (!adding) return;
    setBusy(true);
    setError("");
    try {
      const network = await trustNetwork(adding.cidr, adding.label.trim());
      toast.success(`已信任 ${network.cidr}`);
      setAdding(null);
      reload();
    } catch (failure) {
      setError(protectionError(failure) ?? errorMessage(failure, "暫時無法新增網段。"));
    } finally {
      setBusy(false);
    }
  }

  async function remove(): Promise<boolean> {
    if (!removing) return false;
    try {
      await untrustNetwork(removing.id);
      toast.success(`已移除 ${removing.cidr}`);
      reload();
      return true;
    } catch (failure) {
      toast.error(protectionError(failure) ?? errorMessage(failure, "暫時無法移除網段。"));
      return false;
    }
  }

  const blockRow = (block: SignInBlock, current: boolean) => (
    <Row
      key={block.id}
      icon={block.kind === "ip" ? Globe : UserRound}
      label={
        <ValueText mono truncate="middle" reveal={false}>
          {block.subject}
        </ValueText>
      }
      detail={
        current
          ? `${block.reasonLabel} · ${when(block.expiresAt)} 解除`
          : `${block.reasonLabel} · ${block.clearedAt ? "已解除" : "已到期"}`
      }
      muted={!current}
      onClick={() => setOpen(block)}
    />
  );

  return (
    <>
      <Section caption="狀態">
        <ValueRow
          icon={ShieldCheck}
          label="人機驗證"
          info="使用 Cloudflare Turnstile，設定 TURNSTILE_SITE_KEY 與 TURNSTILE_SECRET_KEY 後啟用。信任網段與登入過的瀏覽器不需要驗證。"
          trailing={<StatusText label={data.turnstile ? "已啟用" : "未設定"} tone="quiet" />}
        />
        <ValueRow
          icon={Globe}
          label="你的位址"
          mono
          value={data.you.address ?? "不明"}
          detail={data.you.trusted ? "在信任網段內" : "不在信任網段內"}
        />
        <ValueRow
          icon={Timer}
          label="限制"
          info={<Rules data={data} />}
          value={`封鎖 ${data.steps.map(span).join("、")}`}
        />
      </Section>

      <Section caption="封鎖中" footer={active.length ? undefined : "沒有封鎖。"}>
        {active.map((block) => blockRow(block, true))}
      </Section>

      {recent.length > 0 && (
        <Section caption="最近 7 天">{recent.map((block) => blockRow(block, false))}</Section>
      )}

      <Section
        caption="信任網段"
        info="這些網段不受單一位址的次數限制，也不需要人機驗證。同一帳號輸錯太多次仍會暫停。"
      >
        {data.networks.map((network) => (
          <ValueRow
            key={network.id}
            icon={Network}
            label={
              <ValueText mono truncate="middle" label="網段">
                {network.cidr}
              </ValueText>
            }
            detail={network.label}
            trailing={
              <RowButton
                destructive
                label={`移除 ${network.cidr}`}
                disabled={removing !== null}
                onClick={() => setRemoving(network)}
              >
                移除
              </RowButton>
            }
          />
        ))}
        <ActionRow
          icon={Plus}
          label="新增信任網段"
          onClick={() => {
            setError("");
            setAdding({ cidr: "", label: "" });
          }}
        />
      </Section>

      <EditSheet
        open={open !== null}
        onOpenChange={(next) => !next && setOpen(null)}
        title={open?.kind === "account" ? "帳號暫停" : "位址封鎖"}
      >
        {open && (
          <>
            <Section>
              <ValueRow label={open.kind === "ip" ? "位址" : "帳號"} mono value={open.subject} />
              <ValueRow label="原因" value={open.reasonLabel} />
              <ValueRow label="第幾次" value={`24 小時內第 ${open.level} 次`} />
              <ValueRow label="封鎖後嘗試" value={`${Math.max(0, open.hits - 1)} 次`} />
              <ValueRow label="開始" value={when(open.firstSeenAt)} />
              <ValueRow label="最後一次" value={when(open.lastSeenAt)} />
              <ValueRow
                label={open.clearedAt ? "解除" : "到期"}
                value={when(open.clearedAt ?? open.expiresAt)}
              />
            </Section>
            {(isActive(open) || open.suggestedNetwork) && (
              <Section>
                {isActive(open) && (
                  <ActionRow label="解除" busy={clearing} onClick={() => void clear(open)} />
                )}
                {open.suggestedNetwork && (
                  <ActionRow
                    label="加入信任網段"
                    disabled={slowClearing}
                    onClick={() => {
                      if (clearing) return;
                      const cidr = open.suggestedNetwork!;
                      setOpen(null);
                      setError("");
                      setAdding({ cidr, label: "" });
                    }}
                  />
                )}
              </Section>
            )}
          </>
        )}
      </EditSheet>

      <EditSheet
        open={adding !== null}
        onOpenChange={(next) => !next && setAdding(null)}
        title="新增信任網段"
        info="只加入實驗室、校園或 VPN 的網段。這些位址的封鎖會一併解除。"
        submitLabel="新增"
        busy={busy}
        disabled={!adding?.cidr || !adding.label.trim()}
        error={error}
        onSubmit={() => void add()}
      >
        <Section label="網段" footer="例如 140.116.0.0/16、2001:db8::/48。">
          <FieldRow id="trusted-cidr" label="CIDR">
            <input
              id="trusted-cidr"
              value={adding?.cidr ?? ""}
              onChange={(event) => {
                setAdding((current) => current && { ...current, cidr: event.target.value.trim() });
                setError("");
              }}
              spellCheck={false}
              autoCapitalize="off"
              placeholder="140.116.0.0/16"
              className={cn(insetControl, "font-mono")}
            />
          </FieldRow>
          <FieldRow id="trusted-label" label="說明">
            <input
              id="trusted-label"
              value={adding?.label ?? ""}
              onChange={(event) =>
                setAdding((current) => current && { ...current, label: event.target.value })
              }
              maxLength={80}
              placeholder="實驗室 VPN"
              className={insetControl}
            />
          </FieldRow>
        </Section>
      </EditSheet>

      {removing && (
        <DeletionReview
          open
          onOpenChange={(next) => !next && setRemoving(null)}
          title={`移除 ${removing.cidr}？`}
          removed={[`信任網段 ${removing.cidr}（${removing.label}）`]}
          changed={["這些位址改用一般次數限制，啟用人機驗證時也需要驗證"]}
          kept={["現有的登入"]}
          hold={false}
          confirmLabel="移除網段"
          onDelete={remove}
        />
      )}
    </>
  );
}

/** The limits, for the ⓘ. */
function Rules({ data }: { data: SignInProtection }) {
  return (
    <div className="grid gap-2">
      <p>次數上限（信任網段只套用帳號的上限）：</p>
      <ul className="grid gap-1">
        {data.rules.map((rule) => (
          <li key={rule.name}>
            {rule.label}：{rule.limit}
          </li>
        ))}
      </ul>
      <p>
        超過就封鎖，24 小時內依序 {data.steps.map(span).join("、")}，到期自動解除。Cloudflare
        無法連線時，次數上限改為 1/{data.strictDivisor}。
      </p>
    </div>
  );
}
