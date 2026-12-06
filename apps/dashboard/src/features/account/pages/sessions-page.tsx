import { LogOut, Monitor, Smartphone } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import { getSessions, revokeAllSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import { ActionRow, RowButton, Section, ValueRow } from "@ncku-hsulab/ui/list";
import { DataState, EmptyState, Notice } from "@ncku-hsulab/ui/page-layout";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { SignerGroups } from "@/features/connect/signing-devices/signers";
import {
  OtherDevicesRequestsSection,
  ThisDeviceRequestsRow,
} from "@/features/auth/device-approval/setting-rows";

const methodLabel: Record<AccountSession["authMethod"], string> = {
  EMAIL: "電子郵件",
  PASSKEY: "Passkey",
  GITHUB: "GitHub",
  DISCORD: "Discord",
  AUTOMATION_KEY: "自動化金鑰",
  DEVICE: "其他裝置核准",
};

const isPhone = (device: string) => /iOS|iPhone|iPad|Android/.test(device);

type Pending = { kind: "one"; session: AccountSession } | { kind: "all" } | null;

/** Every active sign-in with its device, newest first; each can be ended. */
export function SessionsPage({ onLogout }: { onLogout: () => void }) {
  const [sessions, reload] = useResource(getSessions, ["account", "sessions"], false, true);
  const [pending, setPending] = useState<Pending>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");
  // Fixed when the page opens; the list itself is re-read on every visit.
  const [now] = useState(() => Date.now());

  async function confirm() {
    if (!pending || working) return;
    setWorking(true);
    setError("");
    try {
      if (pending.kind === "all") {
        await revokeAllSessions();
        onLogout();
      } else {
        await revokeSession(pending.session.id);
        if (pending.session.current) onLogout();
        else reload();
      }
    } catch (failure) {
      setError(errorMessage(failure, "暫時無法登出這個裝置。"));
    } finally {
      setPending(null);
      setWorking(false);
    }
  }

  // The current device first, then the rest by time. A sign-in that expired while the page
  // was open is no longer shown as active.
  const list =
    sessions.status === "ready"
      ? sessions.value
          .filter((session) => Date.parse(session.expiresAt) > now)
          .sort((a, b) => Number(b.current) - Number(a.current))
      : [];

  const row = (session: AccountSession): ReactNode => (
    <ValueRow
      key={session.id}
      icon={isPhone(session.device) ? Smartphone : Monitor}
      label={session.device}
      detail={`${
        session.authMethod === "DEVICE" && session.approvedBy
          ? `由 ${session.approvedBy} 核准`
          : methodLabel[session.authMethod]
      } · ${formatShortDate(session.createdAt)} 登入`}
      trailing={
        <RowButton
          destructive
          label={`登出 ${session.device}`}
          onClick={() => setPending({ kind: "one", session })}
        >
          登出
        </RowButton>
      }
    />
  );
  const current = list.filter((session) => session.current);
  const others = list.filter((session) => !session.current);
  return (
    <>
      {error && (
        <Notice tone="error" className="mb-4">
          {error}
        </Notice>
      )}
      {sessions.status !== "ready" ? (
        <DataState
          status={sessions.status}
          message={sessions.status === "error" ? sessions.message : undefined}
          onRetry={reload}
          rows={3}
        />
      ) : list.length === 0 ? (
        <EmptyState icon={<Monitor />} title="沒有登入中的裝置" />
      ) : (
        <>
          {current.length > 0 && (
            <Section caption="這台裝置">
              {current.map(row)}
              <ThisDeviceRequestsRow />
            </Section>
          )}
          {others.length > 0 && (
            <Section
              caption="其他裝置"
              info="仍有效的登入，每次最長 30 天。認不得的就登出，再檢查 Passkey。"
            >
              {others.map(row)}
            </Section>
          )}
          <OtherDevicesRequestsSection
            devices={others.flatMap((session) =>
              session.acceptsSignInRequests === null
                ? []
                : [
                    {
                      id: session.id,
                      device: session.device,
                      accepts: session.acceptsSignInRequests,
                    },
                  ],
            )}
            onChanged={reload}
          />
          <SignerGroups />
          {list.length > 1 && (
            <Section label="登出所有裝置">
              <ActionRow
                icon={LogOut}
                label="登出所有裝置"
                destructive
                onClick={() => setPending({ kind: "all" })}
              />
            </Section>
          )}
        </>
      )}
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        destructive
        busy={working}
        onConfirm={() => void confirm()}
        title={pending?.kind === "all" ? "登出所有裝置？" : "登出這個裝置？"}
        description={
          pending?.kind === "all"
            ? "包含這台，之後要重新登入。"
            : pending?.kind === "one" && pending.session.current
              ? "這是目前的裝置，之後要重新登入。"
              : "它下次操作時要重新登入。"
        }
        confirmLabel={pending?.kind === "all" ? "全部登出" : "登出"}
      />
    </>
  );
}
