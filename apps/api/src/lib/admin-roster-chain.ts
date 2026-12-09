import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { openSync, closeSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { WASI } from "node:wasi";

/**
 * The protocol's admin-roster verifier (hsulab-connect-protocol cmd/rosterverify, v0.9.0), run as
 * WASI: the same Go code hsulabd and Connect use, so Portal never reimplements the chain rules. One
 * request on stdin, one response on stdout, no network or file access and no clock. The roster is
 * self-contained (its revokedSigners are inside the versions), so the request names only the pinned
 * genesis, the envelopes and the relying party. The module is built into apps/api/wasm from the
 * version pinned in apps/api/rosterverify.version (apps/api/scripts/rosterverify.sh).
 */

/** One entry of a roster version's revokedSigners (protocol v0.9.0, `policy.RevokedSigner`). */
export type RevokedSigner = {
  userId: string;
  keyId: string;
  revokedAtChainSeq: number;
  revokedAtHeadHash: string;
};

/** The whole request the verifier accepts. Anything else is refused by the verifier. */
export type RosterChainRequest = {
  genesisHash: string;
  versions: unknown[];
  rpId: string;
  origins: string[];
};

export type RosterChainResult =
  | {
      ok: true;
      version: number;
      hash: string;
      admins: { userId: string; chainRootKeyId: string }[];
      /** Cumulative: every entry of the head version. Empty when none (Go omits the field then). */
      revokedSigners: RevokedSigner[];
    }
  | { ok: false; code: string; message: string };

export type RosterVerifier = (request: RosterChainRequest) => Promise<RosterChainResult>;

const modulePath = fileURLToPath(new URL("../../wasm/rosterverify.wasm", import.meta.url));
let compiled: Promise<WebAssembly.Module> | null = null;

/** The compiled module, once per process. A missing file rejects every check (fail closed). */
function module(): Promise<WebAssembly.Module> {
  compiled ??= readFile(modulePath).then((bytes) => WebAssembly.compile(bytes));
  compiled.catch(() => {
    compiled = null;
  });
  return compiled;
}

/** Runs the verifier once: the request goes through a temporary file, the response comes back the same way. */
async function runVerifier(request: unknown): Promise<unknown> {
  const wasm = await module();
  const dir = await mkdtemp(join(tmpdir(), "roster-verify-"));
  try {
    const input = join(dir, "in");
    const output = join(dir, "out");
    await writeFile(input, JSON.stringify(request));
    await writeFile(output, "");
    const stdin = openSync(input, "r");
    const stdout = openSync(output, "w");
    try {
      const wasi = new WASI({
        version: "preview1",
        args: ["rosterverify"],
        env: {},
        stdin,
        stdout,
        stderr: 2,
        returnOnExit: true,
      });
      const instance = await WebAssembly.instantiate(
        wasm,
        wasi.getImportObject() as WebAssembly.Imports,
      );
      wasi.start(instance);
    } finally {
      closeSync(stdin);
      closeSync(stdout);
    }
    return JSON.parse(await readFile(output, "utf8")) as unknown;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Verifies a chain from its genesis. Throws when the verifier cannot run; callers treat that as a refusal. */
export async function verifyRosterChain(request: RosterChainRequest): Promise<RosterChainResult> {
  const out = (await runVerifier({
    genesisHash: request.genesisHash,
    versions: request.versions,
    rpId: request.rpId,
    origins: request.origins,
  })) as (RosterChainResult & { revokedSigners?: RevokedSigner[] }) | null;
  if (typeof out !== "object" || out === null || typeof out.ok !== "boolean") {
    throw new Error("roster verifier returned a malformed response");
  }
  if (!out.ok) return out;
  return { ...out, revokedSigners: out.revokedSigners ?? [] };
}
