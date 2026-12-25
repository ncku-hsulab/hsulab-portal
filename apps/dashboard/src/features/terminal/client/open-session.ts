import {
  getBoundReauthOptions,
  getNewKeyReauthOptions,
  reverifyWithPasskey,
  type IssuedChallenge,
} from "@/features/auth/lib/passkeys";
import { getDeviceChain, getMachineByName } from "@/features/connect/api/client";
import type { DeviceChain } from "@/features/connect/api/types";
import { connectRequest } from "@/features/connect/api/request";
import { CONNECT_ORIGIN } from "@/features/connect/api/token";
import { delegationEnvelope, registerSessionKey } from "@/features/connect/session/binding";
import {
  browserLabel,
  signWithSessionKey,
  withinHighRiskWindow,
} from "@/features/connect/session/key";
import { usableSession } from "@/features/connect/session/signer";
import {
  readSession,
  sessionKeysSupported,
  type SessionRecord,
} from "@/features/connect/session/store";
import {
  chainPasskeys,
  ownerChainProof,
  requestSignature,
} from "@/features/connect/signing/ceremony";
import { keyIdOf, sha256, toBase64Url } from "@/features/connect/signing/bytes";
import { policyTime } from "@/features/connect/signing/document";
import { canonicalBytes } from "@/lib/connect-jcs";
import {
  emitter,
  type DisconnectReason,
  type NotSigner,
  type OpenTerminal,
  type TerminalState,
} from "../session";
import {
  b64url,
  newTerminalKeys,
  noiseDH,
  signEd25519,
  sshPublicKeyLine,
  type TerminalKeys,
} from "./keys";
import { genesisOwner, portalMemberKeys, trustAnchorsOf, type MemberKeys } from "./genesis";
import { signInPasskeyToEnable } from "@/features/connect/session/sign-in-passkey";
import { browserKeyUnavailable, isNotSigner, reasonOfDetail, reasonOfFailure } from "./reasons";
import { terminalBinding, needsNewChallenge } from "./freshness";
import { loadWebterm, type WebtermHandle } from "./webterm-loader";

/*
 * The real terminal (PROTOCOL.md 12.8). Everything secret stays in this tab: the keys are
 * non-extractable WebCrypto keys, Noise and SSH run in the WASM client, and Portal and Connect
 * see neither keystrokes nor output. The steps:
 *
 * 1. the machine, its signed host keys and the caller's chain from Connect;
 * 2. the tab's keys and a hsulab.terminal-key/1 document for this machine, signed by the session
 *    key when its sign-in is under 10 minutes old, else after 確認是你本人 (one Passkey tap, which
 *    also renews the window for what follows);
 * 3. POST /terminal-keys, then an 1-hour certificate for the tab's SSH key;
 * 4. the WASM client opens the relay WebSocket, proves the key, runs Noise and SSH.
 */

const TERMINAL_LIFETIME_MS = 8 * 3600_000;
const relayURL = () => `${CONNECT_ORIGIN.replace(/^http/, "ws")}/v1/browser`;

type MachineDetail = {
  id: string;
  machineKey?: string;
  machineKeyId?: string;
  noiseKey?: string | null;
  online?: boolean;
  /** The enrollment approval bundle (the genesis). Absent: the identity cannot be verified. */
  genesisBundle?: unknown;
};

type Prepared = {
  machine: MachineDetail;
  hostKeys: string;
  keys: TerminalKeys;
  userId: string;
  genesis: string;
  trustAnchors: string[];
  memberKeys: MemberKeys;
  chain: DeviceChain;
};

export const openRealTerminal: OpenTerminal = ({ machine: name, account, cols, rows }) => {
  const data = emitter<Uint8Array>();
  const states = emitter<TerminalState>();
  let state: TerminalState = { kind: "connecting" };
  let size = { cols, rows };
  let handle: WebtermHandle | null = null;
  let registeredKeyId: string | null = null;
  let prepared: Prepared | null = null;
  let reauth: Promise<IssuedChallenge> | null = null;
  let requestedAt = 0;
  let requestOptions = getBoundReauthOptions;
  let mode: "reauth" | "passkey" = "reauth";
  /** Set once this sign-in's Passkey turned out not to sign: the screen that offers the fix. */
  let notSigner: NotSigner | null = null;
  const pending: (Uint8Array | string)[] = [];

  // A function, so TypeScript does not narrow `state` across the awaits below.
  const ended = () => state.kind === "disconnected";
  const set = (next: TerminalState) => {
    state = next;
    states.emit(next);
  };
  const end = (reason: DisconnectReason) => {
    if (state.kind === "disconnected") return;
    set({ kind: "disconnected", reason });
    handle?.close();
    handle = null;
    forget();
  };
  /** The tab is done with the key: Connect revokes it, so the relay and machine drop it too. */
  const forget = () => {
    const keyId = registeredKeyId;
    registeredKeyId = null;
    if (!keyId) return;
    void connectRequest(`/terminal-keys/${encodeURIComponent(keyId)}`, {
      method: "DELETE",
      keepalive: true,
    }).catch(() => undefined);
  };
  const onPageHide = () => end("closed");
  window.addEventListener("pagehide", onPageHide);

  async function prepare(): Promise<Prepared> {
    const summary = await getMachineByName(name);
    const machine = (await connectRequest(
      `/machines/${encodeURIComponent(summary.id)}`,
    )) as MachineDetail;
    const hostDoc = (await connectRequest(
      `/machines/${encodeURIComponent(machine.id)}/ssh-host-keys`,
    )) as {
      envelope?: unknown;
    };
    if (!hostDoc.envelope || !machine.machineKey || !machine.machineKeyId || !machine.noiseKey)
      throw new Error("machine_unprepared");
    // The owner and kind come from the signed genesis; their anchors and the member keys are Portal's. Missing or
    // unusable: the session is not opened (target_unverified).
    const owner = genesisOwner(machine.genesisBundle);
    const [trustAnchors, memberKeys] = await Promise.all([
      trustAnchorsOf(owner),
      portalMemberKeys(),
    ]);
    const chain = await getDeviceChain();
    const keys = await newTerminalKeys();
    return {
      machine,
      hostKeys: JSON.stringify(hostDoc.envelope),
      keys,
      userId: chain.userId,
      genesis: JSON.stringify(machine.genesisBundle),
      trustAnchors,
      memberKeys,
      chain,
    };
  }

  // Issue the document at signing time, even if the tab waited on verification.
  async function issue({ keys, machine: { id: machineId }, userId }: Prepared) {
    const now = new Date();
    const nonce = crypto.getRandomValues(new Uint8Array(16));
    const document = {
      type: "hsulab.terminal-key/1",
      userId,
      machineId,
      publicKey: b64url(keys.helloPublic),
      keyId: await keyIdOf(b64url(keys.helloPublic)),
      noiseKey: b64url(keys.noisePublic),
      noiseKeyId: await keyIdOf(b64url(keys.noisePublic)),
      label: `終端機 · ${browserLabel()}`.slice(0, 80),
      nonce: toBase64Url(nonce),
      issuedAt: policyTime(now),
      expiresAt: policyTime(new Date(now.getTime() + TERMINAL_LIFETIME_MS)),
    };
    const bytes = canonicalBytes(document);
    return { payload: toBase64Url(bytes), challenge: await sha256(bytes) };
  }

  /** The session key may sign the terminal key now (a high-risk step: within 10 minutes). */
  async function freshSession(): Promise<SessionRecord | null> {
    const record = await usableSession();
    return record && withinHighRiskWindow(record.issuedAt) ? record : null;
  }

  async function start() {
    try {
      prepared = await prepare();
      if (ended()) return;
      if (prepared.machine.online === false) return end("offline");
      const cached = await readSession();
      const binding = terminalBinding(cached, prepared.chain.sessionKeys);
      const record = binding === "reuse" ? await freshSession() : null;
      if (record) return await connect(await sessionSigned(record));
      // A re-check would bind this sign-in's Passkey again; when it does not sign, ask a signer.
      if (!(await signInSigns(prepared.chain))) return await askSigner();
      if (ended()) return;
      // The ceremony needs the click's user activation: fetch everything it needs first.
      mode = sessionKeysSupported() ? "reauth" : "passkey";
      requestOptions = binding === "new" ? getNewKeyReauthOptions : getBoundReauthOptions;
      if (mode === "reauth") {
        requestedAt = Date.now();
        reauth = requestOptions();
        void reauth.catch(() => undefined);
      }
      set({ kind: "verifying", busy: false });
    } catch (failure) {
      await fail(failure);
    }
  }

  /** Ends the session, unless the failure only means the sign-in's Passkey does not sign. */
  async function fail(failure: unknown) {
    if (ended()) return;
    // Revocation can race the initial directory read. Offer a fresh one-off
    // signature without changing the account's chain or restoring a retired key.
    if (prepared && !registeredKeyId && mode !== "passkey" && browserKeyUnavailable(failure)) {
      mode = "passkey";
      return set({ kind: "verifying", busy: false });
    }
    if (isNotSigner(failure) && prepared) return askSigner().catch(() => end("not-signer"));
    end(reasonOfFailure(failure));
  }

  /** Whether this sign-in's Passkey is one of the account's signers (unknown counts as yes). */
  async function signInSigns(chain: DeviceChain): Promise<boolean> {
    const credentialId = (await readSession().catch(() => undefined))?.assertion?.credentialId;
    if (!credentialId) return true;
    return chain.keys.some(
      (key) => key.kind === "PASSKEY" && !key.revokedAt && key.credentialId === credentialId,
    );
  }

  /**
   * This sign-in's Passkey does not sign: the signer Passkeys sign this one terminal key instead
   * (mode passkey), and the page offers turning signing on for the sign-in's Passkey when it can.
   */
  async function askSigner() {
    mode = "passkey";
    const chain = await getDeviceChain();
    if (prepared) prepared = { ...prepared, chain };
    const signers = chain.keys.filter((key) => key.kind === "PASSKEY" && !key.revokedAt);
    const enable = await signInPasskeyToEnable(chain);
    notSigner = { hasSigner: signers.length > 0, enable };
    if (!ended()) set({ kind: "verifying", busy: false, notSigner });
  }

  async function sessionSigned(record: SessionRecord) {
    const { payload } = await issue(prepared!);
    const signature = await signWithSessionKey(record, payload);
    return {
      envelope: { payload, signatures: [signature] },
      delegation: delegationEnvelope(record),
    };
  }

  async function verify(otherDevice = false) {
    if (state.kind !== "verifying" || state.busy || !prepared) return;
    set({ kind: "verifying", busy: true, ...(notSigner ? { notSigner } : {}) });
    try {
      if (mode === "passkey") {
        // Every signer Passkey is offered (the browser's sheet picks), or a phone's by QR.
        const { payload, challenge } = await issue(prepared);
        if (ended()) return;
        const signature = await requestSignature(
          challenge,
          await chainPasskeys(prepared.chain.keys),
          { otherDevice },
        );
        return await connect({
          envelope: { payload, signatures: [signature] },
          delegation: null,
        });
      }
      const ready = await (needsNewChallenge(requestedAt, Date.now()) ? requestOptions() : reauth!);
      if (ended()) return;
      await reverifyWithPasskey(ready, { otherDevice });
      if (ended()) return;
      await registerSessionKey();
      const record = await freshSession();
      if (record) return await connect(await sessionSigned(record));
      // Portal kept the previous browser key: sign this one document with the Passkey instead.
      mode = "passkey";
      set({ kind: "verifying", busy: false });
    } catch (failure) {
      if (failure instanceof DOMException || (failure as Error)?.name === "CeremonyCancelled") {
        // Cancelled: the person may try again from the same screen.
        if (notSigner) return set({ kind: "verifying", busy: false, notSigner });
        return end("verification");
      }
      await fail(failure);
    }
  }

  async function connect(signed: { envelope: unknown; delegation: unknown }) {
    if (ended()) return;
    const p = prepared!;
    const registered = (await connectRequest("/terminal-keys", {
      method: "POST",
      body: { envelope: signed.envelope },
    })) as { id: string; keyId: string };
    registeredKeyId = registered.keyId;
    if (ended()) return forget();
    const cert = (await connectRequest("/ssh/certificates", {
      method: "POST",
      body: {
        machineId: p.machine.id,
        publicKey: sshPublicKeyLine(p.keys.sshPublic),
        deviceKeyId: registered.id,
        // A certificate is for one named account (PROTOCOL.md 12.28).
        account,
      },
    })) as { certificate: string; keyId: string; principals: string[] };
    if (!cert.principals.includes(account)) return end("refused");
    // The chain now includes a root the re-check may just have made (12.3.4).
    const proofs = await ownerChainProof(await getDeviceChain());
    const links = (proofs[0] as { links?: unknown[] } | undefined)?.links ?? [];
    const proof = JSON.stringify({
      links,
      ...(signed.delegation ? { delegation: signed.delegation } : {}),
      terminal: signed.envelope,
    });
    if (ended()) return;
    const webterm = await loadWebterm();
    if (ended()) return;
    handle = webterm.open({
      relayURL: relayURL(),
      userId: p.userId,
      machineId: p.machine.id,
      grantId: cert.keyId.split(":")[1] ?? "",
      terminalKeyId: registered.keyId,
      proof,
      targetNoiseKey: p.machine.noiseKey!,
      machinePublicKey: p.machine.machineKey!,
      genesisKeyId: p.machine.machineKeyId!,
      genesis: p.genesis,
      trustAnchors: p.trustAnchors,
      memberKeys: p.memberKeys,
      rpId: location.hostname,
      hostKeys: p.hostKeys,
      sshUser: account,
      sshCertificate: cert.certificate,
      sshPublicKey: b64url(p.keys.sshPublic),
      noisePublicKey: b64url(p.keys.noisePublic),
      cols: size.cols,
      rows: size.rows,
      term: "xterm-256color",
      signHello: (message) => signEd25519(p.keys.hello, message),
      noiseDH: (peer) => noiseDH(p.keys.noise, peer),
      sshSign: (bytes) => signEd25519(p.keys.ssh, bytes),
      onData: (bytes) => data.emit(bytes),
      onState: (next, detail) => {
        if (next === "connected") {
          set({ kind: "connected", latencyMs: null });
          for (const chunk of pending.splice(0)) handle?.write(chunk);
        } else if (next === "closed") end(reasonOfDetail(detail));
      },
      onLatency: (ms) => {
        if (state.kind === "connected") set({ kind: "connected", latencyMs: Math.round(ms) });
      },
    });
  }

  void start();

  return {
    write(input) {
      if (state.kind === "connected" && handle) handle.write(input);
      else if (state.kind !== "disconnected") pending.push(input);
    },
    resize(nextCols, nextRows) {
      size = { cols: nextCols, rows: nextRows };
      handle?.resize(nextCols, nextRows);
    },
    verify: (options) => void verify(options?.otherDevice ?? false),
    close() {
      window.removeEventListener("pagehide", onPageHide);
      end("closed");
    },
    onData: data.on,
    onState(listener) {
      listener(state);
      return states.on(listener);
    },
  };
};
