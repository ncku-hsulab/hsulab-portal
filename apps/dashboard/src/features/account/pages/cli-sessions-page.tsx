import { useState } from "react";
import { Ellipsis, LogOut, Monitor, Server, ShieldMinus, SquareTerminal } from "lucide-react";
import { ConfirmDialog } from "@ncku-hsulab/ui/confirm-dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@ncku-hsulab/ui/dropdown-menu";
import { Row, Section } from "@ncku-hsulab/ui/list";
import { NavIconButton } from "@ncku-hsulab/ui/nav-actions";
import { StatusBadge } from "@ncku-hsulab/ui/status-badge";
import { EmptyState, Notice, PageState } from "@ncku-hsulab/ui/page-layout";
import { ListSkeleton } from "@ncku-hsulab/ui/skeleton";
import { formatShortDate } from "@ncku-hsulab/ui/lib/format";
import { listMachines } from "@/features/connect/api/client";
import {
  cliScopeLabel,
  cliSessionName,
  keepCliConnectOnly,
  listCliSessions,
  revokeCliSession,
  type CliSession,
} from "@/features/cli/cli-sessions";
import { useResource } from "@/hooks/use-resource";
import { errorMessage } from "@/lib/errors";

/**
 * 帳號安全 › CLI 登入: every hsulab CLI sign-in of the person, with its scope and the machine it
 * was made for (a label). 登出 ends it at once; 只保留 Connect only ever narrows it.
 */
export function CliSessionsPage() {
  const [sessions, reload] = useResource(listCliSessions, ["cli", "sessions"], false, true);
  // The machine names come from Connect; without them a sign-in still shows, just unnamed.
  const [machines] = useResource(
    (signal) =>
      listMachines("mine", signal)
        .then((data) => data.items)
        .catch(() => []),
    ["connect", "machines", "mine", "names"],
  );
  const [pending, setPending] = useState<CliSession | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState("");

  if (sessions.status !== "ready")
    return (
      <PageState
        status={sessions.status}
        message={sessions.status === "error" ? sessions.message : undefined}
        onRetry={reload}
        skeleton={<ListSkeleton variant="value" groups={1} rows={3} />}
      />
    );
  const names = new Map(
    machines.status === "ready" ? machines.value.map((machine) => [machine.id, machine.name]) : [],
  );

  async function act(action: () => Promise<void>, fallback: string) {
    if (working) return;
    setWorking(true);
    setError("");
    try {
      await action();
      reload();
    } catch (failure) {
      setError(errorMessage(failure, fallback));
      reload();
    } finally {
      setWorking(false);
    }
  }

  if (sessions.value.length === 0)
    return (
      <EmptyState
        icon={<SquareTerminal className="size-5" aria-hidden />}
        title="沒有 CLI 登入"
        info="用 hsulab CLI 登入後，會出現在這裡。"
      />
    );

  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}
      <Section footer="只保留 Connect 的登入不能管理帳號或發佈內容，適合共用伺服器。">
        {sessions.value.map((session) => {
          const machine = session.machineId ? (names.get(session.machineId) ?? "其他機器") : null;
          const used = session.lastUsedAt ? formatShortDate(session.lastUsedAt) : "尚未使用";
          return (
            <Row
              key={session.id}
              icon={machine ? Server : Monitor}
              label={deviceName(session)}
              badges={session.current ? <StatusBadge label="這台電腦" tone="neutral" /> : undefined}
              detail={machine ? `${machine} · ${used}` : used}
              value={cliScopeLabel[session.scope]}
              trailing={
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <NavIconButton icon={Ellipsis} label={`${deviceName(session)} 的選項`} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="w-52">
                    {session.scope === "full" && (
                      <DropdownMenuItem
                        disabled={working}
                        onSelect={() =>
                          void act(
                            () => keepCliConnectOnly(session.id),
                            "暫時無法調整權限，這個登入沒有任何變更。",
                          )
                        }
                      >
                        <ShieldMinus aria-hidden />
                        只保留 Connect
                      </DropdownMenuItem>
                    )}
                    <DropdownMenuItem variant="destructive" onSelect={() => setPending(session)}>
                      <LogOut aria-hidden />
                      登出
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              }
            />
          );
        })}
      </Section>
      <ConfirmDialog
        open={pending !== null}
        onOpenChange={(open) => !open && setPending(null)}
        title={`登出 ${pending ? deviceName(pending) : ""}？`}
        description="登出後，這台電腦的 hsulab CLI 需要重新登入才能使用。"
        confirmLabel="登出"
        destructive
        busy={working}
        onConfirm={() => {
          const target = pending;
          if (!target) return;
          void act(async () => {
            await revokeCliSession(target.id);
            setPending(null);
          }, "暫時無法登出，這個登入沒有任何變更。");
        }}
      />
    </>
  );
}

/** 「HsuLab CLI (lab-gpu-01)」 reads as just the device: the page already says these are CLI sign-ins. */
function deviceName(session: CliSession): string {
  const name = cliSessionName(session);
  return /^HsuLab CLI \((.+)\)$/.exec(name)?.[1] ?? name;
}
