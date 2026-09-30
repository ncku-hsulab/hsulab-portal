import assert from "node:assert/strict";
import test from "node:test";
import { Hono } from "hono";
import { clientInfo } from "../src/lib/device.ts";

test("only a whitelisted socket peer may supply a valid visitor address", async () => {
  const app = new Hono();
  app.get("/", (c) => c.json(clientInfo(c, true, ["172.29.46.2"])));
  const request = async (peer: string, headers: Record<string, string>) => {
    const response = await app.request(
      "/",
      { headers },
      {
        incoming: { socket: { remoteAddress: peer } },
      },
    );
    return (await response.json()).ipAddress;
  };
  assert.equal(await request("172.29.46.2", { "cf-connecting-ip": "2001:db8::1" }), "2001:db8::1");
  assert.equal(await request("192.0.2.3", { "cf-connecting-ip": "198.51.100.4" }), "192.0.2.3");
  assert.equal(await request("172.29.46.2", { "cf-connecting-ip": "not-an-ip" }), "172.29.46.2");
  assert.equal(
    await request("172.29.46.2", { "x-forwarded-for": "spoofed, 198.51.100.4" }),
    "198.51.100.4",
  );
});
