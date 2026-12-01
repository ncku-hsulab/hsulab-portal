import { Plus } from "lucide-react";
import { getApps, getPasskeys, recordAppOpen } from "@/api/client";
import type { Me } from "@/api/contract";
import { ApplicationIcon } from "@/components/application-icon";
import { PageHeader } from "@/components/page-layout";
import { StatusText } from "@/components/status-text";
import { Button } from "@/components/ui/button";
import { getTokens } from "@/features/access-tokens/client";
import { getDeviceChain, listMachines, listRequests } from "@/features/connect/api/client";
import { useConnectAvailability } from "@/features/connect/lib/availability";
import { presence } from "@/features/connect/lib/format";
import { useConnect } from "@/features/connect/lib/query";
import { getInbox } from "@/features/notifications/client";
import { inboxKey } from "@/features/notifications/notification-bell";
import { loadMonitoring } from "@/features/operations/status/client";
import { overallSummary } from "@/features/operations/status/model";
import { useResource } from "@/hooks/use-resource";
import { useNavigate } from "@/lib/navigate";
import { quickLaunch, workspaceAttention } from "./model";
import { AttentionList, OverviewRow, OverviewSection, rowList, SectionState } from "./parts";

const toneOf = { good: "good", bad: "bad", none: "quiet", warn: "warn" } as const;

/**
 * 我的總覽 (docs/CONSOLE-IA.md §5): what is waiting on me, quick launch, my machines, unread
 * notifications and service health. Each part reads on its own, from the same cache as the
 * page it links to, so a slow read never holds up the rest.
 */
export function WorkspaceOverview({ me, services }: { me: Me; services: boolean }) {
  const connectUp = useConnectAvailability() === "up" && services;
  const [machines] = useConnect(["machines", "mine"], (signal) => listMachines("mine", signal), {
    enabled: connectUp,
  });
  const [incoming] = useConnect(
    ["requests", "incoming"],
    (signal) => listRequests("incoming", signal),
    { enabled: connectUp },
  );
  const mine = machines.status === "ready" ? machines.value.items.filter((item) => item.mine) : [];
  const pendingRequests =
    incoming.status === "ready"
      ? incoming.value.filter((request) => request.status === "PENDING").length
      : null;
  // Only someone who has to sign (owns a machine or decides requests) needs a signing device.
  const needsChain = mine.length > 0 || (pendingRequests ?? 0) > 0;
  const [chain] = useConnect(["device-keys"], (signal) => getDeviceChain(signal), {
    enabled: connectUp && needsChain,
  });
  const [passkeys] = useResource(getPasskeys, ["account", "passkeys"]);
  const [tokens] = useResource((signal) => getTokens("me", signal), ["access-tokens", "me"]);

  const signingMissing =
    !needsChain || !connectUp
      ? false
      : chain.status === "ready"
        ? !chain.value.keys.some((key) => !key.revokedAt && key.kind !== "MACHINE")
        : chain.status === "error" && chain.code === "no_signer_chain"
          ? true
          : null;
  const attention = workspaceAttention({
    pendingRequests,
    signingMissing,
    passkeys: passkeys.status === "ready" ? passkeys.value.length : null,
    tokens: tokens.status === "ready" ? tokens.value.items : null,
  });
  const waiting =
    passkeys.status === "loading" ||
    tokens.status === "loading" ||
    (connectUp && incoming.status === "loading");

  return (
    <>
      <PageHeader title={`${me.displayName}，你好`} description="你的應用、機器與待處理事項。" />
      <div className="grid gap-x-10 gap-y-9 lg:grid-cols-2">
        <OverviewSection title="需要你處理" className="lg:col-span-2">
          <AttentionList items={attention} loading={waiting} empty="目前沒有需要你處理的事。" />
        </OverviewSection>
        <QuickLaunch />
        {connectUp && (
          <OverviewSection title="我的機器" more={{ href: "/connect", label: "HsuLab Connect" }}>
            {machines.status !== "ready" ? (
              <SectionState status={machines.status} error="機器狀態暫時無法載入。" />
            ) : mine.length === 0 ? (
              <AddMachineHint />
            ) : (
              <ul className={rowList}>
                {mine.slice(0, 5).map((machine) => {
                  const state = presence(machine);
                  return (
                    <OverviewRow
                      key={machine.id}
                      href={`/connect/m/${machine.name}`}
                      title={machine.name}
                      detail={<StatusText label={state.label} tone={state.tone} />}
                    />
                  );
                })}
              </ul>
            )}
          </OverviewSection>
        )}
        <UnreadNotifications />
        {services && <ServiceHealth />}
      </div>
    </>
  );
}

function AddMachineHint() {
  const navigate = useNavigate();
  return (
    <div className="flex flex-wrap items-center gap-3 px-1 py-2">
      <p className="min-w-0 flex-1 text-[14px] text-muted-foreground">
        把電腦或伺服器加入後，就能在任何地方連線與分享。
      </p>
      <Button variant="outline" className="rounded-full" onClick={() => navigate("/connect/add")}>
        <Plus aria-hidden />
        加入機器
      </Button>
    </div>
  );
}

function QuickLaunch() {
  const [apps] = useResource(getApps, ["apps"]);
  const launch = apps.status === "ready" ? quickLaunch(apps.value) : [];
  return (
    <OverviewSection title="快速開啟" more={{ href: "/apps", label: "所有應用" }}>
      {apps.status !== "ready" ? (
        <SectionState status={apps.status} error="應用暫時無法載入。" />
      ) : launch.length === 0 ? (
        <p className="px-1 py-3 text-[14px] text-muted-foreground">
          {apps.value.length ? "收藏或開啟過的應用會出現在這裡。" : "你目前還沒有可以使用的應用。"}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-1 sm:grid-cols-3">
          {launch.map((app) => (
            <li key={app.id}>
              <a
                href={app.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`開啟${app.name}（新分頁）`}
                onClick={() => void recordAppOpen(app.id).catch(() => undefined)}
                className="flex min-h-14 items-center gap-3 rounded-2xl px-2 py-2 transition-colors hover:bg-muted/60 focus-visible:bg-muted/60 focus-visible:outline-none"
              >
                <ApplicationIcon app={app} />
                <span className="min-w-0 truncate text-[14px] font-medium">{app.name}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </OverviewSection>
  );
}

function UnreadNotifications() {
  const [inbox] = useResource((signal) => getInbox({}, signal), [...inboxKey, "overview"]);
  const unread = inbox.status === "ready" ? inbox.value.items.filter((item) => !item.readAt) : [];
  return (
    <OverviewSection
      title={
        inbox.status === "ready" && inbox.value.unread
          ? `未讀通知 · ${inbox.value.unread}`
          : "未讀通知"
      }
      more={{ href: "/notifications", label: "所有通知" }}
    >
      {inbox.status !== "ready" ? (
        <SectionState status={inbox.status} error="通知暫時無法載入。" />
      ) : unread.length === 0 ? (
        <p className="px-1 py-3 text-[14px] text-muted-foreground">沒有未讀的通知。</p>
      ) : (
        <ul className={rowList}>
          {unread.slice(0, 4).map((item) => (
            <OverviewRow
              key={item.id}
              href={item.url || "/notifications"}
              title={item.title}
              detail={item.body}
            />
          ))}
        </ul>
      )}
    </OverviewSection>
  );
}

function ServiceHealth() {
  const [monitoring] = useResource(loadMonitoring, ["status", "monitoring"], true);
  return (
    <OverviewSection title="服務狀態" more={{ href: "/status", label: "服務狀態" }}>
      {monitoring.status !== "ready" ? (
        <SectionState status={monitoring.status} error="服務狀態暫時無法載入。" />
      ) : !monitoring.value.configured ? (
        <p className="px-1 py-3 text-[14px] text-muted-foreground">尚未設定服務監控。</p>
      ) : (
        <ServiceSummaryRows services={monitoring.value.services} />
      )}
    </OverviewSection>
  );
}

export function ServiceSummaryRows({
  services,
}: {
  services: { id: string; name: string; state: "up" | "down" | "unknown" }[];
}) {
  const summary = overallSummary(services);
  const down = services.filter((service) => service.state === "down");
  return (
    <ul className={rowList}>
      <OverviewRow
        href="/status"
        tone={toneOf[summary.tone]}
        title={summary.text}
        detail={`${services.length} 個服務受監控`}
      />
      {down.slice(0, 4).map((service) => (
        <OverviewRow
          key={service.id}
          href={`/status/${encodeURIComponent(service.id)}`}
          tone="bad"
          title={service.name}
          detail="無法連線"
        />
      ))}
    </ul>
  );
}
