/**
 * The terminal's transport, as the page sees it. The real client (PROTOCOL.md 12.8: Go compiled
 * to WebAssembly, Noise + SSH end to end, keys in WebCrypto) implements `TerminalSession`; the
 * page never sees keys, frames or the relay. Until it lands, development builds use a fake shell
 * (`mock/`), and production builds say the terminal is not available.
 */

/** Why a session ended. The page words each one (`terminal-app.tsx`). */
export type DisconnectReason =
  /** The remote shell exited, or the person closed the session. */
  | "closed"
  /** The connection dropped (network, relay). */
  | "network"
  /** The machine is offline or its daemon does not answer. */
  | "offline"
  /** No SSH access to this machine or account (relay `browser_*` refusals, hsulabd). */
  | "refused"
  /** The terminal key's open window or lifetime passed; a new one needs a new verification. */
  | "expired"
  /** Access, the key, the sign-in or the signer was revoked. */
  | "revoked"
  /** The Passkey verification was cancelled or failed. */
  | "verification"
  /** The host key does not match the machine-signed `hsulab.host-keys/1`: never retried. */
  | "host-key"
  /** The machine's genesis is not anchored to a trusted signer, so its identity is unverified: never retried. */
  | "target-unverified"
  /** This build has no terminal client. */
  | "unavailable";

export type TerminalState =
  | { kind: "connecting" }
  /**
   * The last verification is older than 10 minutes (the 12.3 high-risk rule): the page shows the
   * Passkey ceremony and calls `verify()` from the person's tap. `busy` while the prompt is up.
   */
  | { kind: "verifying"; busy: boolean }
  /** `latencyMs`: the last round trip, or null before the first measurement. */
  | { kind: "connected"; latencyMs: number | null }
  | { kind: "disconnected"; reason: DisconnectReason };

export type Unsubscribe = () => void;

export interface TerminalSession {
  /** Bytes typed or pasted, already encoded by xterm (UTF-8 for strings). */
  write(data: Uint8Array | string): void;
  /** The terminal's size in cells; sent as an SSH window-change. */
  resize(cols: number, rows: number): void;
  /**
   * Starts the Passkey verification while the state is `verifying`. Called from a click, so the
   * WebAuthn prompt has the user activation browsers require.
   */
  verify(): void;
  /** Ends the session (state becomes `disconnected` with `closed`). Safe to call twice. */
  close(): void;
  /** Output from the remote side. */
  onData(listener: (data: Uint8Array) => void): Unsubscribe;
  /** State changes; the current state is delivered right away. */
  onState(listener: (state: TerminalState) => void): Unsubscribe;
}

export type OpenTerminalParams = {
  /** The machine's name (a DNS label), as in the URL. */
  machine: string;
  /** The local account to log in as; one of the caller's `sshLogin.accounts`. */
  account: string;
  cols: number;
  rows: number;
};

export type OpenTerminal = (params: OpenTerminalParams) => TerminalSession;

/** A tiny listener set shared by the implementations. */
export function emitter<T>() {
  const listeners = new Set<(value: T) => void>();
  return {
    on(listener: (value: T) => void): Unsubscribe {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    emit(value: T) {
      for (const listener of listeners) listener(value);
    },
  };
}

/** A session that only says this build has no client. */
export const openUnavailableTerminal: OpenTerminal = () => {
  const state: TerminalState = { kind: "disconnected", reason: "unavailable" };
  return {
    write() {},
    resize() {},
    verify() {},
    close() {},
    onData: () => () => {},
    onState(listener) {
      listener(state);
      return () => {};
    },
  };
};

/**
 * Where the real client plugs in. Development (and a `--mode terminal-mock` build, for checking
 * the CSP) gets the fake shell; both conditions are replaced at build time, so a production
 * bundle contains neither the branch nor the mock's chunk.
 */
export async function loadTerminalClient(): Promise<OpenTerminal> {
  if (import.meta.env.DEV || import.meta.env.MODE === "terminal-mock") {
    const { openMockTerminal } = await import("./mock/mock-session");
    return openMockTerminal;
  }
  // The WASM client (hsulab-connect-protocol `cmd/webterm`), SRI-checked when it loads.
  if (__WEBTERM__ === null) return openUnavailableTerminal;
  const [{ openRealTerminal }, { terminalKeysSupported }] = await Promise.all([
    import("./client/open-session"),
    import("./client/keys"),
  ]);
  return (await terminalKeysSupported()) ? openRealTerminal : openUnavailableTerminal;
}
