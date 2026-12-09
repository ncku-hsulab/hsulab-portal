import { emitter, type OpenTerminal, type TerminalState } from "../session";
import { FakeShell } from "./fake-shell";
import { RECENT_SIGN_IN_MS as HIGH_RISK_WINDOW_MS } from "../../../../../../packages/recent-sign-in.ts";

/**
 * DEV ONLY. `TerminalSession` over the fake shell, with the real client's states and timing:
 * connecting, then the Passkey step on the first open of this page (later opens within 10
 * minutes skip it, like the 12.3 window), then connected with a latency that moves a little.
 * `?mockTerminal=passkey-fail` makes the Passkey step fail; `slow` connects after 2.5 s.
 */

let verifiedAt = 0;

const option = () => new URLSearchParams(window.location.search).get("mockTerminal") ?? "";

export const openMockTerminal: OpenTerminal = ({ machine, account, cols, rows }) => {
  const encoder = new TextEncoder();
  const data = emitter<Uint8Array>();
  const states = emitter<TerminalState>();
  let state: TerminalState = { kind: "connecting" };
  let latency = 24;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  const later = (ms: number, run: () => void) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      run();
    }, ms);
    timers.add(timer);
  };
  let ticker: ReturnType<typeof setInterval> | undefined;

  const set = (next: TerminalState) => {
    state = next;
    states.emit(next);
  };
  const end = (reason: "closed" | "network" | "verification") => {
    if (state.kind === "disconnected") return;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    clearInterval(ticker);
    set({ kind: "disconnected", reason });
  };

  const shell = new FakeShell(
    account,
    machine,
    { cols, rows },
    {
      output: (text) => data.emit(encoder.encode(text)),
      exit: (reason) => end(reason),
      latency: (ms) => {
        latency = ms;
        if (state.kind === "connected") set({ kind: "connected", latencyMs: latency });
      },
    },
  );

  const connect = () => {
    set({ kind: "connected", latencyMs: null });
    shell.start();
    later(400, () => state.kind === "connected" && set({ kind: "connected", latencyMs: latency }));
    ticker = setInterval(() => {
      if (state.kind !== "connected") return;
      const jitter = Math.round((Math.random() - 0.5) * Math.min(12, latency / 4));
      set({ kind: "connected", latencyMs: Math.max(1, latency + jitter) });
    }, 2000);
  };

  later(option() === "slow" ? 2500 : 650, () => {
    if (Date.now() - verifiedAt < HIGH_RISK_WINDOW_MS) connect();
    else set({ kind: "verifying", busy: false });
  });

  return {
    write(input) {
      if (state.kind !== "connected") return;
      shell.write(typeof input === "string" ? input : new TextDecoder().decode(input));
    },
    resize(nextCols, nextRows) {
      shell.resize({ cols: nextCols, rows: nextRows });
    },
    verify() {
      if (state.kind !== "verifying" || state.busy) return;
      set({ kind: "verifying", busy: true });
      later(1100, () => {
        if (option() === "passkey-fail") return end("verification");
        verifiedAt = Date.now();
        connect();
      });
    },
    close: () => end("closed"),
    onData: data.on,
    onState(listener) {
      listener(state);
      return states.on(listener);
    },
  };
};
