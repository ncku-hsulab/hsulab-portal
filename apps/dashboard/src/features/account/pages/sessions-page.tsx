import { LogOut, Monitor, MonitorSmartphone, Smartphone, SquareTerminal } from "lucide-react";
import { useState } from "react";
import { getSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { ActionRow, NavigationRow, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { useNestedPages } from "@ncku-hsulab/ui/navigation/nested-pages";
import { EmptyState, Notice, PageHeader, PageState } from "@ncku-hsulab/ui/page-layout";
import { useRememberedCount } from "@ncku-hsulab/ui/loading";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { ViewTransition } from "@ncku-hsulab/ui/view-transition";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { SignerGroups } from "@/features/connect/signing-devices/signers";
import {
  OtherDevicesRequestsSection,
  ThisDeviceRequestsRow,
} from "@/features/auth/device-approval/setting-rows";
import { securityCrumbs } from "../crumbs";

const methodLabel: Record<AccountSession["authMethod"], string> = {
  EMAIL: "電子郵件",
  PASSKEY: "Passkey",
  GITHUB: "GitHub",
  DISCORD: "Discord",
  AUTOMATION_KEY: "自動化金鑰",
  DEVICE: "其他裝置核准",
};

const BASE = "/security/sessions";
/** How many other browsers 登入裝置 shows before 全部登入裝置. */
const RECENT = 3;

type View = { name: "list" } | { name: "all" };
const parseView = (pathname: string): View =>
  pathname.slice(BASE.length).replace(/\/$/, "") === "/all" ? { name: "all" } : { name: "list" };
const viewPath = (view: View) => (view.name === "all" ? `${BASE}/all` : BASE);

/**
 * One row of the list: a sign-in, or several of the same browser and system from the same
 * address (a browser signed in again after its cookies were cleared), which read as one device.
 * Newest first; the current sign-in is always a row of its own.
 */
export type DeviceEntry = {
  key: string;
  kind: AccountSession["kind"];
  device: string;
  current: boolean;
  /** Newest first. */
  sessions: AccountSession[];
};

/** Live sign-ins as device rows, newest first, the same browser at one address folded into one. */
export function deviceEntries(sessions: readonly AccountSession[], now: number): DeviceEntry[] {
  const entries = new Map<string, DeviceEntry>();
  const live = sessions
    .filter((session) => Date.parse(session.expiresAt) > now)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  for (const session of live) {
    const key = session.current
      ? `current:${session.id}`
      : // CLI sign-ins are one per computer and named after it: never folded.
        session.kind === "cli"
        ? `cli:${session.id}`
        : `browser:${session.device}:${session.ipAddress ?? ""}`;
    const entry = entries.get(key);
    if (entry) entry.sessions.push(session);
    else
      entries.set(key, {
        key,
        kind: session.kind,
        device: session.device,
        current: session.current,
        sessions: [session],
      });
  }
  return [...entries.values()];
}

/** 「gpu-lab」 from 「HsuLab CLI (gpu-lab)」: under 命令列 the computer's name is the label. */
const cliName = (device: string) => /^HsuLab CLI \((.+)\)$/.exec(device)?.[1] ?? "HsuLab CLI";

const isPhone = (device: string) => /iOS|iPhone|iPad|Android/.test(device);

type Pending = { kind: "entry"; entry: DeviceEntry } | { kind: "others"; count: number } | null;

/**
 * 帳號安全 › 登入裝置: this device, the few other browsers used last, and 全部登入裝置, a page of
 * every sign-in by kind (瀏覽器, 命令列) with 接收登入請求, signing and 登出其他所有裝置
 * (2026-12-07). Every row can be signed out.
 */
export function SessionsPage({ onLogout }: { onLogout: () => void }) {
  const [sessions, reload] = useResource(getSessions, ["account", "sessions"], false, true);
  const { view, go, back } = useNestedPages(parseView, viewPath);
  const [pending, setPending] = useState<Pending>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  // Fixed when the page opens; the list itself is re-read on every visit.
  const [now] = useState(() => Date.now());

  const all = sessions.status === "ready" ? deviceEntries(sessions.value, now) : [];
  const current = all.filter((entry) => entry.current);
  const others = all.filter((entry) => !entry.current);
  const browsers = others.filter((entry) => entry.kind === "browser");
  const clis = others.filter((entry) => entry.kind === "cli");
  const total = all.reduce((sum, entry) => sum + entry.sessions.length, 0);
  const otherSessions = others.flatMap((entry) => entry.sessions);

  async function confirm() {
    if (!pending || working) return;
    setWorking(true);
    setError("");
    try {
      const ended = pending.kind === "others" ? otherSessions : pending.entry.sessions;
      await Promise.all(ended.map((session) => revokeSession(session.id)));
      if (pending.kind === "entry" && pending.entry.current) onLogout();
      else reload();
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法登出這個裝置。"));
      reload();
    } finally {
      setPending(null);
      setWorking(false);
    }
  }

  const row = (entry: DeviceEntry, markCurrent = false) => {
    const [latest] = entry.sessions;
    const cli = entry.kind === "cli";
    const label = cli ? cliName(entry.device) : entry.device;
    const how =
      latest!.authMethod === "DEVICE" && latest!.approvedBy
        ? `由 ${latest!.approvedBy} 核准`
        : methodLabel[latest!.authMethod];
    // One short line (DESIGN.md §3 L4): how and when, or how many times and the last.
    const when =
      entry.sessions.length > 1
        ? `${entry.sessions.length} 次登入 · ${formatShortDate(latest!.createdAt)}`
        : formatShortDate(latest!.createdAt);
    return (
      <ValueRow
        key={entry.key}
        icon={cli ? SquareTerminal : isPhone(entry.device) ? Smartphone : Monitor}
        label={label}
        detail={[
          markCurrent && entry.current ? "這台裝置" : null,
          cli || entry.sessions.length > 1 ? null : how,
          when,
        ]
          .filter(Boolean)
          .join(" · ")}
        trailing={
          <RowButton
            destructive
            label={`登出 ${label}`}
            onClick={() => setPending({ kind: "entry", entry })}
          >
            登出
          </RowButton>
        }
      />
    );
  };

  const crumbs = securityCrumbs(
    { label: "登入裝置", href: BASE, onNavigate: () => back({ name: "list" }) },
    { label: "全部登入裝置", href: viewPath({ name: "all" }) },
  );

  const rows = useRememberedCount(
    "sessions",
    sessions.status === "ready" ? Math.min(others.length, RECENT) + 1 : undefined,
    2,
  );
  let body: React.ReactNode = null;
  if (sessions.status !== "ready") body = null;
  else if (view.name === "all")
    body = (
      <>
        {error && (
          <Notice tone="error" className="mb-4">
            {error}
          </Notice>
        )}
        {current.length + browsers.length > 0 && (
          <Section
            caption="瀏覽器"
            info="仍有效的登入，每次最長 30 天。同一個瀏覽器在同一個位址的多次登入合成一列。認不得的就登出，再檢查 Passkey。"
          >
            {current.map((entry) => row(entry, true))}
            {browsers.map((entry) => row(entry))}
          </Section>
        )}
        {clis.length > 0 && (
          <Section
            caption="命令列"
            info="用 hsulab auth login 登入的電腦。命令列不接收登入請求；登出後要重新登入 CLI。"
          >
            {clis.map((entry) => row(entry))}
          </Section>
        )}
        <OtherDevicesRequestsSection
          devices={browsers.flatMap((entry) => {
            const [latest] = entry.sessions;
            return latest!.acceptsSignInRequests === null
              ? []
              : [{ id: latest!.id, device: entry.device, accepts: latest!.acceptsSignInRequests }];
          })}
          onChanged={reload}
        />
        <SignerGroups />
        {otherSessions.length > 0 && (
          <Section label="登出其他所有裝置">
            <ActionRow
              icon={LogOut}
              label="登出其他所有裝置"
              destructive
              onClick={() => setPending({ kind: "others", count: otherSessions.length })}
            />
          </Section>
        )}
      </>
    );
  else
    body = (
      <>
        {error && (
          <Notice tone="error" className="mb-4">
            {error}
          </Notice>
        )}
        {all.length === 0 ? (
          <EmptyState icon={<Monitor />} title="沒有登入中的裝置" />
        ) : (
          <>
            {current.length > 0 && (
              <Section caption="這台裝置">
                {current.map((entry) => row(entry))}
                <ThisDeviceRequestsRow />
              </Section>
            )}
            {others.length > 0 && (
              <Section
                caption="其他裝置"
                info="最近用過的瀏覽器。仍有效的登入每次最長 30 天，認不得的就登出，再檢查 Passkey。"
              >
                {browsers.slice(0, RECENT).map((entry) => row(entry))}
                <NavigationRow
                  icon={MonitorSmartphone}
                  title="全部登入裝置"
                  value={String(total)}
                  href={viewPath({ name: "all" })}
                  onNavigate={() => go({ name: "all" })}
                />
              </Section>
            )}
          </>
        )}
      </>
    );

  const content = (
    <>
      {view.name === "all" && (
        <PageHeader phoneTitle="bar" breadcrumbs={crumbs} title="全部登入裝置" />
      )}
      <PageState
        status={sessions.status}
        message={sessions.status === "error" ? sessions.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="navigation" caption groups={2} rows={rows} />}
      >
        {body}
      </PageState>
    </>
  );

  const entry = pending?.kind === "entry" ? pending.entry : null;
  return (
    <>
      <ViewTransition viewKey={viewPath(view)} depth={view.name === "all" ? 1 : 0}>
        {content}
      </ViewTransition>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void confirm()}
        title={pending?.kind === "others" ? "登出其他所有裝置？" : "登出這個裝置？"}
        description={
          pending?.kind === "others"
            ? `這台保持登入；其他 ${pending.count} 個登入下次操作時要重新登入。`
            : entry?.current
              ? "這是目前的裝置，之後要重新登入。"
              : entry && entry.sessions.length > 1
                ? `它的 ${entry.sessions.length} 次登入都會結束，下次操作時要重新登入。`
                : "它下次操作時要重新登入。"
        }
        confirmLabel={pending?.kind === "others" ? "全部登出" : "登出"}
      />
    </>
  );
}
