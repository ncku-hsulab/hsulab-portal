import net from "node:net";

/**
 * A loopback port nothing listens on now. CI runs integration checks in parallel (scripts/ci/run.ts),
 * so a server whose address goes into its config before it listens takes one of these, never a
 * fixed number another check may hold.
 */
const reservedPorts = new Set([3001, 3002, 5174, 55432, 32772, 32773, 59000]);

export function checkTestPort(port: number) {
  if (!Number.isInteger(port) || port < 1 || port > 65535 || reservedPorts.has(port))
    throw new Error(`Invalid or reserved CI port: ${port}`);
  return port;
}

export async function freePort(): Promise<number> {
  const port = await new Promise<number>((done, fail) => {
    const server = net.createServer();
    server.once("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => done(port));
    });
  });
  return reservedPorts.has(port) ? freePort() : port;
}
