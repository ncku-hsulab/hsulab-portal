import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * A DSM stand-in for the member-deletion tests: local users, a File Station tree of folders,
 * and CopyMove/Delete tasks that finish after `taskPolls` status calls. Anything it does not
 * model is recorded in `unexpected` and refused, so a test notices a DSM call it did not plan.
 */
export type FakeUser = { name: string; uid: number; description: string; expired: string };
/** One row of SYNO.Core.Share.Permission list_by_user, as DSM 7.3.2 answers it. */
export type FakePermission = {
  name: string;
  inherit: string;
  is_aclmode: boolean;
  is_custom: boolean;
  is_deny: boolean;
  is_mask: boolean;
  is_readonly: boolean;
  is_writable: boolean;
  is_sync_share: boolean;
  is_unite_permission: boolean;
  share_path: string;
};
export type FakeShare = {
  name: string;
  desc: string;
  hidden: boolean;
  is_usb_share: boolean;
  uuid: string;
  vol_path: string;
};
export type FakeCall = { api: string; method: string; params: Record<string, string> };

export async function startFakeDsm() {
  const directory = mkdtempSync(join(tmpdir(), "portal-fake-dsm-"));
  let tls: { key: Buffer; cert: Buffer };
  try {
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
        "-keyout",
        join(directory, "key.pem"),
        "-out",
        join(directory, "cert.pem"),
      ],
      { stdio: "ignore" },
    );
    tls = {
      key: readFileSync(join(directory, "key.pem")),
      cert: readFileSync(join(directory, "cert.pem")),
    };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
  const users = new Map<string, FakeUser>();
  /** Every existing folder, as a File Station path. */
  const folders = new Set<string>();
  const tasks = new Map<string, { polls: number; finish: () => void }>();
  const shares: FakeShare[] = [];
  /** Each user's right to every shared folder. */
  const permissions = new Map<string, FakePermission[]>();
  const calls: FakeCall[] = [];
  const unexpected: string[] = [];
  const state = { taskPolls: 1, down: false, nextTask: 1 };

  const server = createServer(tls, async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const params = Object.fromEntries(new URLSearchParams(body));
    const { api = "", method = "" } = params;
    calls.push({ api, method, params });
    const reply = (data: unknown = {}) => res.end(JSON.stringify({ success: true, data }));
    const error = (code: number) => res.end(JSON.stringify({ success: false, error: { code } }));
    res.setHeader("content-type", "application/json");
    if (state.down) {
      res.statusCode = 503;
      return res.end("{}");
    }
    if (api === "SYNO.API.Auth") return reply(method === "login" ? { sid: "fake-session" } : {});
    if (api === "SYNO.Core.User") {
      const user = users.get(params.name ?? "");
      if (method === "get") return user ? reply({ users: [user] }) : error(3106);
      if (method === "list") return reply({ total: users.size, users: [...users.values()] });
      if (method === "set" && user) {
        if (params.expired) user.expired = params.expired;
        return reply();
      }
      if (method === "delete") {
        const names = JSON.parse(params.name ?? "[]") as string[];
        for (const name of names) users.delete(name);
        // DSM deletes a deleted user's home folder with it; the job must have moved it first.
        for (const name of names)
          for (const path of Array.from(folders))
            if (path === `/homes/${name}` || path.startsWith(`/homes/${name}/`))
              folders.delete(path);
        return reply();
      }
    }
    if (api === "SYNO.Core.Share" && method === "list")
      return reply({ total: shares.length, shares });
    if (api === "SYNO.Core.Share.Permission" && method === "list_by_user") {
      const rows = permissions.get(params.name ?? "");
      if (!rows) return error(3300);
      const offset = Number(params.offset);
      return reply({
        total: rows.length,
        shares: rows.slice(offset, offset + Number(params.limit)),
      });
    }
    const task = (finish: () => void) => {
      const taskid = `FileStation_${state.nextTask++}`;
      tasks.set(taskid, { polls: 0, finish });
      return reply({ taskid });
    };
    const status = () => {
      const running = tasks.get(params.taskid ?? "");
      if (!running) return error(599);
      running.polls += 1;
      if (running.polls < state.taskPolls) return reply({ finished: false });
      running.finish();
      tasks.delete(params.taskid!);
      return reply({ finished: true });
    };
    if (api === "SYNO.FileStation.List" && method === "getinfo")
      return reply({
        files: [
          folders.has(params.path!) ? { path: params.path } : { path: params.path, code: 408 },
        ],
      });
    if (api === "SYNO.FileStation.CreateFolder" && method === "create") {
      const path = `${params.folder_path}/${params.name}`;
      if (params.force_parent !== "true" && !folders.has(params.folder_path!)) return error(408);
      folders.add(path);
      return reply({ folders: [{ path }] });
    }
    if (api === "SYNO.FileStation.CopyMove") {
      if (method === "start") {
        const source = params.path!;
        const name = source.slice(source.lastIndexOf("/") + 1);
        if (!folders.has(source) || !folders.has(params.dest_folder_path!)) return error(408);
        return task(() => {
          for (const path of Array.from(folders))
            if (path === source || path.startsWith(`${source}/`)) {
              folders.add(`${params.dest_folder_path}/${name}${path.slice(source.length)}`);
              if (params.remove_src === "true") folders.delete(path);
            }
        });
      }
      if (method === "status") return status();
    }
    if (api === "SYNO.FileStation.Delete") {
      if (method === "start") {
        const target = params.path!;
        return task(() => {
          for (const path of Array.from(folders))
            if (path === target || path.startsWith(`${target}/`)) folders.delete(path);
        });
      }
      if (method === "status") return status();
    }
    unexpected.push(`${api}.${method}`);
    return error(9999);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("no address");
  return {
    users,
    folders,
    shares,
    permissions,
    calls,
    unexpected,
    state,
    env: {
      NAS_API_ORIGIN: `https://127.0.0.1:${address.port}`,
      NAS_API_USERNAME: "test-connector",
      NAS_API_PASSWORD: "fake-test-password-".repeat(3),
      NAS_API_CA_PEM: tls.cert.toString(),
      NAS_API_SERVERNAME: "localhost",
    },
    /** The DSM calls that change something (everything but reads and sign-in). */
    writes: () =>
      calls
        .filter(
          (call) =>
            call.api !== "SYNO.API.Auth" &&
            !["get", "list", "list_by_user", "getinfo", "status"].includes(call.method),
        )
        .map((call) => `${call.api}.${call.method}`),
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((failure) => (failure ? reject(failure) : resolve())),
      );
      tls.key.fill(0);
    },
  };
}
export type FakeDsm = Awaited<ReturnType<typeof startFakeDsm>>;
