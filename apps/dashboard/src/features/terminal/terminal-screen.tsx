import { Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@ncku-hsulab/ui/button";
import { PendingIndicator } from "@ncku-hsulab/ui/loading";
import { PasskeyIcon } from "@ncku-hsulab/ui/passkey-icon";
import { useMediaQuery } from "@ncku-hsulab/ui/hooks/use-media-query";
import { TerminalHeader } from "./header";
import { KeyBar } from "./key-bar";
import {
  activeModifiers,
  anyModifier,
  consumeModifiers,
  encodeKey,
  encodeText,
  noModifiers,
  tapModifier,
  type Modifier,
  type SpecialKey,
} from "./keys";
import { guardPaste } from "./paste";
import { PasteConfirm, PasteField } from "./paste-dialogs";
import { SearchBar } from "./search-bar";
import {
  loadTerminalClient,
  type DisconnectReason,
  type NotSigner,
  type OpenTerminal,
  type TerminalSession,
  type TerminalState,
} from "./session";
import { TerminalMenu, useTerminalPreferences, type TerminalPreferences } from "./terminal-menu";
import { GestureHintLayer, useTouchGestures } from "./touch-gestures";
import { useTouchSelection } from "./touch-select";
import { clampFont } from "./theme";
import { useXterm } from "./use-xterm";
import {
  Ceremony,
  CeremonyInline,
  FullScreen,
  passkeyWaiting,
  primaryClass,
} from "@ncku-hsulab/ui/full-screen";
import { FlowHero } from "@/features/connect/lib/ceremony-hero";

/**
 * One terminal session to `account@machine`: the bar, the terminal, the key bar on touch
 * screens, and the session's states over it (連線中, the Passkey step, 已中斷 with 重新連線).
 * Output goes straight into xterm and input straight to the session; nothing is stored.
 */

const ended: Record<DisconnectReason, { title: string; line: string; retry: boolean }> = {
  closed: { title: "已結束", line: "工作階段已經結束。", retry: true },
  network: { title: "已中斷", line: "網路連線中斷了。", retry: true },
  offline: { title: "已中斷", line: "這台機器離線。", retry: true },
  refused: { title: "無法登入", line: "這台機器不接受這個帳號的連線。", retry: true },
  expired: { title: "已中斷", line: "授權已到期，重新連線時要再驗證一次。", retry: true },
  revoked: { title: "已中斷", line: "你在這台機器的存取已被撤銷。", retry: false },
  "not-signer": {
    title: "需要能簽署的 Passkey",
    line: "這次登入的 Passkey 不能簽署。",
    retry: true,
  },
  verification: { title: "沒有完成驗證", line: "需要 Passkey 才能開啟終端機。", retry: true },
  "host-key": {
    title: "已停止連線",
    line: "機器的主機金鑰和簽署的不一致，請通知機器的擁有者或管理員。",
    retry: false,
  },
  "host-keys-unsupported": {
    title: "無法連線",
    line: "網頁終端機不支援這台機器的主機金鑰，請改用 hsulab CLI。",
    retry: false,
  },
  "target-unverified": {
    title: "已停止連線",
    line: "無法確認這台機器的身分，請通知機器的擁有者或管理員。",
    retry: false,
  },
  unavailable: { title: "無法使用", line: "網頁終端機沒有啟用。", retry: false },
};

const DIM = "\x1b[2m";
const RESET = "\x1b[0m";

export function TerminalScreen({
  machine,
  account,
  accounts,
  popup,
  backLabel,
  onBack,
  onSwitchAccount,
  onPopOut,
}: {
  machine: string;
  account: string;
  accounts: string[];
  popup: boolean;
  backLabel: string;
  onBack: () => void;
  onSwitchAccount: (() => void) | null;
  onPopOut: (() => void) | null;
}) {
  const container = useRef<HTMLDivElement>(null);
  const touch = useMediaQuery("(pointer: coarse)");
  const [preferences, setPreferences] = useTerminalPreferences(touch);
  // Set synchronously by a pinch, so two quick steps never drop one.
  const preferencesNow = useRef(preferences);
  const applyPreferences = (next: TerminalPreferences) => {
    preferencesNow.current = next;
    setPreferences(next);
  };
  const [client, setClient] = useState<OpenTerminal | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<TerminalState>({ kind: "connecting" });
  const [modifiers, setModifiers] = useState(noModifiers);
  // The xterm input handler is set once; it reads the key bar's modifiers from here.
  const modifiersRef = useRef(modifiers);
  useEffect(() => {
    modifiersRef.current = modifiers;
  }, [modifiers]);
  const [searching, setSearching] = useState(false);
  const [confirmText, setConfirmText] = useState<string | null>(null);
  const [pasteField, setPasteField] = useState(false);
  const session = useRef<TerminalSession | null>(null);

  const send = (data: string) => session.current?.write(data);
  const paste = (raw: string) => {
    const guard = guardPaste(raw);
    if (guard.kind === "send") xterm?.terminal.paste(guard.text);
    else if (guard.kind === "confirm") setConfirmText(guard.text);
  };

  const xterm = useXterm(container, preferences, {
    onInput: (data) => {
      // A modifier from the key bar applies to the next key typed on the software keyboard.
      const current = modifiersRef.current;
      if (anyModifier(current) && [...data].length === 1) {
        send(encodeText(data, activeModifiers(current)));
        setModifiers(consumeModifiers(current));
        return;
      }
      send(data);
    },
    onResize: (cols, rows) => session.current?.resize(cols, rows),
    onPaste: paste,
    onFind: () => setSearching(true),
  });
  const terminal = xterm?.terminal ?? null;
  const selection = useTouchSelection(container, terminal);
  const gesture = useTouchGestures(
    container,
    terminal,
    {
      key: (key) => pressKey(key),
      zoom: (step) =>
        applyPreferences({
          ...preferencesNow.current,
          fontSize: clampFont(preferencesNow.current.fontSize + step),
        }),
    },
    touch,
  );

  useEffect(() => {
    let live = true;
    void loadTerminalClient().then((open) => live && setClient(() => open));
    return () => {
      live = false;
    };
  }, []);

  // One session per attempt; 重新連線 starts the next.
  useEffect(() => {
    if (!client || !terminal) return;
    if (attempt > 0) terminal.write(`\r\n${DIM}── 重新連線 ──${RESET}\r\n`);
    const opened = client({ machine, account, cols: terminal.cols, rows: terminal.rows });
    session.current = opened;
    const offData = opened.onData((data) => terminal.write(data));
    const offState = opened.onState((next) => {
      setState(next);
      if (next.kind === "connected" && !touch) terminal.focus();
    });
    // Leaving the page ends the session (the real client also revokes its key, best effort).
    const leave = () => opened.close();
    window.addEventListener("pagehide", leave);
    return () => {
      window.removeEventListener("pagehide", leave);
      offData();
      offState();
      opened.close();
      if (session.current === opened) session.current = null;
    };
  }, [client, terminal, attempt, machine, account, touch]);

  const refocus = () => {
    if (!touch || document.documentElement.querySelector("[data-keyboard]")) terminal?.focus();
  };

  const pressKey = (key: SpecialKey) => {
    send(
      encodeKey(key, activeModifiers(modifiers), {
        applicationCursor: terminal?.modes.applicationCursorKeysMode ?? false,
      }),
    );
    terminal?.scrollToBottom();
    setModifiers(consumeModifiers(modifiers));
  };
  const pressText = (text: string) => {
    send(encodeText(text, activeModifiers(modifiers)));
    terminal?.scrollToBottom();
    setModifiers(consumeModifiers(modifiers));
  };
  const pressModifier = (key: Modifier) =>
    setModifiers(tapModifier(modifiers, key, performance.now()));
  const readClipboard = async () => {
    // Nothing to paste into until the session is open.
    if (state.kind !== "connected") return;
    try {
      const text = await navigator.clipboard.readText();
      paste(text);
    } catch {
      setPasteField(true);
    }
  };

  const disconnected = state.kind === "disconnected" ? ended[state.reason] : null;

  return (
    <>
      <TerminalHeader
        title={`${account}@${machine}`}
        popup={popup}
        backLabel={backLabel}
        onBack={onBack}
        state={state}
        onMenuClosed={(event) => {
          event.preventDefault();
          // 搜尋 opened the bar while the menu still held focus; its field takes it now.
          const field = document.querySelector<HTMLInputElement>("[data-terminal-search]");
          if (field) field.focus();
          else refocus();
        }}
        menu={
          <TerminalMenu
            touch={touch}
            state={state}
            preferences={preferences}
            onPreferences={applyPreferences}
            onSearch={() => setSearching(true)}
            onPaste={() => void readClipboard()}
            onSwitchAccount={accounts.length > 1 ? onSwitchAccount : null}
            onPopOut={popup || touch ? null : onPopOut}
            onDisconnect={() => session.current?.close()}
            onReconnect={() => setAttempt((value) => value + 1)}
          />
        }
      />
      {searching && xterm && (
        <SearchBar
          search={xterm.search}
          onClose={() => {
            setSearching(false);
            terminal?.focus();
          }}
        />
      )}
      <div className="terminal-surface relative min-h-0 flex-1">
        <div
          ref={container}
          aria-label="終端機"
          className={`terminal-host absolute inset-0 transition-opacity duration-200 ${disconnected ? "opacity-40" : ""}`}
        />
        <GestureHintLayer hint={gesture} />
        {/* Connecting is shown in place, over the (empty) terminal: the flow never leaves it. */}
        {state.kind === "connecting" && (
          <div className="pointer-events-none absolute inset-0 grid place-items-center">
            <PendingIndicator pending label="正在連線" />
          </div>
        )}
        {/* The Passkey step and every ending come from inside the same surface, under the bar
            (its ‹ is the way out), with the full-screen module's column and motion. */}
        <CeremonyInline show={state.kind === "verifying"}>
          {state.kind === "verifying" &&
            (state.notSigner ? (
              <NotSignerStep
                machine={machine}
                state={state.notSigner}
                busy={state.busy}
                onVerify={(otherDevice) => session.current?.verify({ otherDevice })}
                popup={popup}
              />
            ) : (
              <Ceremony
                phase={state.busy ? "waiting" : "idle"}
                hero={
                  <FlowHero
                    from={{ kind: "account", label: account }}
                    to={{ kind: "machine", label: machine }}
                    link="SSH"
                    phase={state.busy ? "waiting" : "idle"}
                  />
                }
                title={`開啟 ${machine} 的終端機`}
                lead="上次驗證已超過 10 分鐘。"
                action={{
                  label: "用 Passkey 繼續",
                  icon: <PasskeyIcon aria-hidden />,
                  onClick: () => session.current?.verify(),
                }}
                quiet={[
                  {
                    label: "用其他裝置",
                    onClick: () => session.current?.verify({ otherDevice: true }),
                  },
                ]}
                waiting={passkeyWaiting(false)}
              />
            ))}
        </CeremonyInline>
        <CeremonyInline show={Boolean(disconnected)} see>
          {disconnected && (
            <FullScreen>
              <div role="alert" className="flex w-full flex-col items-center">
                <h1 className="text-[26px] leading-[1.3] font-semibold tracking-tight text-balance sm:text-[30px]">
                  {disconnected.title}
                </h1>
                <p className="mt-2 text-[15px] text-pretty text-muted-foreground">
                  {disconnected.line}
                </p>
              </div>
              <div className="mt-10 flex w-full flex-col items-center gap-1">
                {disconnected.retry ? (
                  <Button className={primaryClass} onClick={() => setAttempt((value) => value + 1)}>
                    重新連線
                  </Button>
                ) : (
                  <Button className={primaryClass} onClick={onBack}>
                    {popup ? "關閉" : "返回"}
                  </Button>
                )}
              </div>
            </FullScreen>
          )}
        </CeremonyInline>
        {selection.prompt && (
          <button
            type="button"
            data-copy-prompt
            className="copy-prompt absolute z-10 flex h-10 -translate-x-1/2 items-center gap-1.5 rounded-full bg-foreground px-4 text-[15px] font-medium text-background shadow-lg focus-inset"
            ref={(element) => {
              element?.style.setProperty("left", `${selection.prompt?.x ?? 0}px`);
              element?.style.setProperty("top", `${selection.prompt?.y ?? 0}px`);
            }}
            onClick={() => {
              const text = terminal?.getSelection() ?? "";
              if (text) void navigator.clipboard?.writeText(text);
              selection.dismiss();
            }}
          >
            <Copy className="size-4" aria-hidden />
            複製
          </button>
        )}
      </div>
      {touch && state.kind !== "verifying" && !disconnected && (
        <KeyBar
          modifiers={modifiers}
          onModifier={pressModifier}
          onKey={pressKey}
          onText={pressText}
          onPaste={() => void readClipboard()}
        />
      )}
      <PasteConfirm
        text={confirmText}
        onCancel={() => {
          setConfirmText(null);
          refocus();
        }}
        onPaste={(text) => {
          setConfirmText(null);
          xterm?.terminal.paste(text);
          refocus();
        }}
      />
      <PasteField
        open={pasteField}
        onCancel={() => setPasteField(false)}
        onPaste={(text) => {
          setPasteField(false);
          const guard = guardPaste(text);
          if (guard.kind !== "empty") xterm?.terminal.paste(guard.text);
          refocus();
        }}
      />
    </>
  );
}

/**
 * This sign-in's Passkey does not sign: never a dead end. Any signer Passkey (the browser's sheet
 * lists them all), another device's Passkey by QR, or turning signing on for this one (on its
 * Passkey page; a chain change asks for its own Passkey).
 */
function NotSignerStep({
  machine,
  state,
  busy,
  onVerify,
  popup,
}: {
  machine: string;
  state: NotSigner;
  busy: boolean;
  onVerify: (otherDevice: boolean) => void;
  popup: boolean;
}) {
  const open = (href: string) =>
    popup ? window.open(href, "_blank") : window.location.assign(href);
  const enable = state.enable
    ? {
        label: "開啟這把 Passkey 的簽署",
        onClick: () => open(`/security/passkeys/${state.enable!.passkeyId}?sign=1`),
      }
    : null;
  const phase = busy ? "waiting" : "idle";
  if (!state.hasSigner)
    return (
      <Ceremony
        phase={phase}
        stepKey="no-signer"
        hero={
          <FlowHero
            from={{ kind: "passkey", label: "Passkey" }}
            to={{ kind: "machine", label: machine }}
            link="SSH"
            phase={phase}
          />
        }
        title="還沒有能簽署的 Passkey"
        lead="開啟簽署後，才能開啟終端機。"
        action={enable ?? { label: "管理 Passkey", onClick: () => open("/security/passkeys") }}
      />
    );
  return (
    <Ceremony
      phase={phase}
      stepKey="not-signer"
      hero={
        <FlowHero
          from={{ kind: "passkey", label: "Passkey" }}
          to={{ kind: "machine", label: machine }}
          link="SSH"
          phase={phase}
        />
      }
      title="改用能簽署的 Passkey"
      lead="這次登入的 Passkey 還不能簽署。"
      action={{
        label: "用其他 Passkey",
        icon: <PasskeyIcon aria-hidden />,
        onClick: () => onVerify(false),
      }}
      quiet={[{ label: "用其他裝置", onClick: () => onVerify(true) }, ...(enable ? [enable] : [])]}
      waiting={passkeyWaiting(false)}
    />
  );
}
