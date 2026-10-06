import { LogOut, Monitor, Smartphone } from "lucide-react";
import { useState } from "react";
import { getSessions, revokeAllSessions, revokeSession } from "@/api/client";
import type { AccountSession } from "@/api/contract";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { CardItem } from "@/components/filter-tabs";
import { DataState, Notice, PageHeader } from "@/components/page-layout";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";
import { formatShortDate } from "@/lib/format-date";

const methodLabel: Record<AccountSession["authMethod"], string> = {
  EMAIL: "電子郵件",
  PASSKEY: "Passkey",
  GITHUB: "GitHub",
  DISCORD: "Discord",
};

const isPhone = (device: string) => /iOS|Android/.test(device);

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

  return (
    <>
      <PageHeader
        title="登入裝置"
        description="目前仍有效的登入：每次登入最長 30 天，到期、登出或撤銷後就不再列出。這不是受信任裝置清單；認不得的請登出，並檢查 Passkey 等登入方式。"
      />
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
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {list.map((session, index) => {
            const Icon = isPhone(session.device) ? Smartphone : Monitor;
            return (
              <CardItem key={session.id} index={index}>
                <div className="flex items-center gap-3.5 px-4 py-3.5">
                  <span className="grid size-9 shrink-0 place-items-center rounded-full bg-muted">
                    <Icon className="size-[18px]" aria-hidden />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {session.device}
                      {session.current && <StatusBadge label="這個裝置" tone="good" />}
                    </p>
                    <p className="mt-0.5 truncate text-[13px] text-muted-foreground">
                      {methodLabel[session.authMethod]}
                      {session.ipAddress && ` · ${session.ipAddress}`}
                    </p>
                    <p className="truncate text-[13px] text-muted-foreground">
                      登入 {formatShortDate(session.createdAt)} · 到期{" "}
                      {formatShortDate(session.expiresAt)}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => setPending({ kind: "one", session })}
                  >
                    登出
                  </Button>
                </div>
              </CardItem>
            );
          })}
        </ul>
      )}
      {list.length > 1 && (
        <Button
          variant="outline"
          className="mt-4 w-full rounded-full text-destructive hover:bg-destructive/10 hover:text-destructive sm:w-auto"
          onClick={() => setPending({ kind: "all" })}
        >
          <LogOut />
          登出所有裝置
        </Button>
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
            ? "所有裝置都會被登出，包含目前這個瀏覽器，需要重新登入。"
            : pending?.kind === "one" && pending.session.current
              ? "這是目前的裝置，登出後需要重新登入。"
              : "該裝置下次操作時需要重新登入。"
        }
        confirmLabel={pending?.kind === "all" ? "全部登出" : "登出"}
      />
    </>
  );
}
