import { UserRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { Row, Section } from "@ncku-hsulab/ui/list";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { CeremonyInline, FullScreen, primaryClass } from "@ncku-hsulab/ui/full-screen";
import { TerminalHeader } from "./header";
import { loadMachineAccess, problemCopy, type MachineAccess } from "./machine-access";
import { TerminalScreen } from "./terminal-screen";
import { popupFeatures, RETURN_KEY, terminalUrl, type TerminalParams } from "./url";
import { followVisualViewport } from "./viewport";

/**
 * The terminal document (`terminal.html`): which machine and account, then the session. One
 * screen at a time, like an app: loading, the account picker (only with more than one account),
 * a problem with its one way out, or the terminal itself.
 */
export function TerminalApp({ params }: { params: TerminalParams | null }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => (root.current ? followVisualViewport(root.current) : undefined), []);
  return (
    <div ref={root} className="terminal-root">
      {params ? <TerminalFlow params={params} /> : <NoMachine />}
    </div>
  );
}

function TerminalFlow({ params }: { params: TerminalParams }) {
  const [attempt, setAttempt] = useState(0);
  // The answer for one attempt; a new attempt shows loading until its own answer arrives.
  const [loaded, setLoaded] = useState<{ attempt: number; access: MachineAccess } | null>(null);
  const access = loaded?.attempt === attempt ? loaded.access : null;
  const [account, setAccount] = useState<string | null>(params.account);
  const [picking, setPicking] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    loadMachineAccess(params.machine, controller.signal).then(
      (result) => setLoaded({ attempt, access: result }),
      () => undefined,
    );
    return () => controller.abort();
  }, [params.machine, attempt]);

  const machine = access?.status === "ready" ? access.machine : params.machine;
  const back = () => goBack(params);
  const backLabel = `返回 ${machine}`;
  const title = `${account && !picking ? `${account}@` : ""}${machine} · 終端機`;
  useEffect(() => {
    document.title = title;
  }, [title]);

  if (!access || access.status === "error") {
    const problem = access?.status === "error" ? problemCopy[access.problem] : null;
    return (
      <>
        <TerminalHeader
          // The account asked for is already known: the bar does not change once connected.
          title={account ? `${account}@${machine}` : machine}
          popup={params.popup}
          backLabel={backLabel}
          onBack={back}
          state={null}
        />
        <main className="relative flex-1">
          {!problem && (
            <div className="absolute inset-0 grid place-items-center">
              {/* One state from the click to the prompt: reading the machine is part of connecting. */}
              <PendingIndicator pending label="正在連線" />
            </div>
          )}
          <CeremonyInline show={Boolean(problem)}>
            {problem && (
              <Problem
                title={problem.title}
                line={problem.line}
                action={
                  access?.status === "error" && access.problem === "unreachable"
                    ? { label: "再試一次", onClick: () => setAttempt((value) => value + 1) }
                    : {
                        label:
                          access?.status === "error" && access.problem === "signed-out"
                            ? "登入"
                            : "返回",
                        onClick: back,
                      }
                }
              />
            )}
          </CeremonyInline>
        </main>
      </>
    );
  }

  const allowed = account && access.accounts.includes(account) ? account : null;
  const chosen = allowed ?? (access.accounts.length === 1 ? access.accounts[0]! : null);
  if (!chosen || picking) {
    return (
      <>
        <TerminalHeader
          title={machine}
          popup={params.popup}
          backLabel={backLabel}
          onBack={back}
          state={null}
        />
        <main className="flex-1 overflow-y-auto overscroll-contain px-4 pt-6 sm:pt-12">
          <div className="mx-auto w-full max-w-md">
            <Section caption="登入帳號">
              {access.accounts.map((name) => (
                <Row
                  key={name}
                  icon={UserRound}
                  label={<span className="font-mono">{name}</span>}
                  chevron
                  onClick={() => {
                    setAccount(name);
                    setPicking(false);
                    // Reload keeps the choice; it replaces, so back still leaves the terminal.
                    window.history.replaceState(
                      null,
                      "",
                      terminalUrl({
                        machine,
                        account: name,
                        back: params.back,
                        popup: params.popup,
                      }),
                    );
                  }}
                />
              ))}
            </Section>
          </div>
        </main>
      </>
    );
  }

  return (
    <TerminalScreen
      key={chosen}
      machine={machine}
      account={chosen}
      accounts={access.accounts}
      popup={params.popup}
      backLabel={backLabel}
      onBack={back}
      onSwitchAccount={() => setPicking(true)}
      onPopOut={() => {
        const opened = window.open(
          terminalUrl({ machine, account: chosen, back: params.back, popup: true }),
          `hsulab-terminal-${machine}`,
          popupFeatures(window.screen),
        );
        if (opened) back();
      }}
    />
  );
}

function NoMachine() {
  return (
    <main className="relative flex-1">
      <CeremonyInline show>
        <Problem
          title="沒有指定機器"
          line="從機器的 SSH 頁開啟終端機。"
          action={{
            label: "前往 HsuLab Connect",
            onClick: () => window.location.replace("/connect"),
          }}
        />
      </CeremonyInline>
    </main>
  );
}

/** A problem with its one way out, in the full-screen module's column. */
function Problem({
  title,
  line,
  action,
}: {
  title: string;
  line: string;
  action: { label: string; onClick: () => void };
}) {
  return (
    <FullScreen>
      <div role="alert" className="flex w-full flex-col items-center">
        <h1 className="text-[26px] leading-[1.3] font-semibold tracking-tight text-balance sm:text-[30px]">
          {title}
        </h1>
        <p className="mt-2 text-[15px] text-pretty text-muted-foreground">{line}</p>
      </div>
      <Button className={`mt-10 ${primaryClass}`} onClick={action.onClick}>
        {action.label}
      </Button>
    </FullScreen>
  );
}

/**
 * ‹: a pop-out closes; a terminal opened from the machine page goes back to it (the history
 * entry, so the page returns where it was); anything else replaces this page with the machine's
 * SSH page, so back from there does not reopen the terminal.
 */
function goBack(params: TerminalParams) {
  if (params.popup) {
    window.close();
    // A window the browser will not close (opened by hand) goes to the machine instead.
    setTimeout(() => window.location.replace(params.back), 150);
    return;
  }
  let opener: string | null = null;
  try {
    opener = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
  } catch {
    // Storage blocked: fall through to replace.
  }
  if (opener === params.back && window.history.length > 1) window.history.back();
  else window.location.replace(params.back);
}
