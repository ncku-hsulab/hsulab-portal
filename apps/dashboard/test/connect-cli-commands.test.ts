import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { NetworkSnapshot } from "../src/features/connect/network/model";
import { meshAddress } from "../src/features/connect/lib/format";
import {
  cliCommands,
  ownerNetworkGrant,
  sshExample,
} from "../src/features/connect/lib/cli-commands";

const checked = readFileSync(join(import.meta.dir, "fixtures/cli-commands.txt"), "utf8")
  .split("\n")
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith("#"));

test("every command a Connect page shows is in the list hsulab-cli checks", () => {
  for (const command of Object.values(cliCommands)) expect(checked).toContain(command);
});

test("Connect uses one host for the owner SSH and TCP examples", () => {
  expect(meshAddress("gpu1")).toBe("gpu1.hsulab.internal");
  expect(cliCommands.dial.replace("<machine>", "gpu1")).toBe(
    "hsulab connect dial gpu1.hsulab.internal 5432",
  );
  expect(sshExample("gpu1", "alice")).toEqual([
    "hsulab connect ssh setup gpu1",
    "ssh alice@gpu1.hsulab.internal",
  ]);
  expect(sshExample("gpu1", undefined)).toBeUndefined();
  expect(sshExample("server;exit", "alice")).toBeUndefined();
  expect(sshExample("gpu1", "-v")).toBeUndefined();
});
test("a gateway, an old wildcard or the terminal alone cannot supply a direct owner example", () => {
  const graph: NetworkSnapshot = {
    nodes: [
      {
        id: "one",
        name: "gpu1",
        kind: "PERSONAL",
        address: "10.77.1.1",
        owner: "alice",
        online: true,
        canOpen: true,
      },
    ],
    selectors: [{ id: "s", type: "owner-machines", label: "同帳號", members: ["one", "two"] }],
    grants: [{ to: "one", selector: "s", ports: "all", ssh: false }],
  };
  expect(ownerNetworkGrant(graph, "one")?.ports).toBe("all");
  expect(ownerNetworkGrant(graph, "one")?.ssh).toBe(false);
  expect(ownerNetworkGrant({ ...graph, grants: [] }, "one")).toBeUndefined();
  expect(
    ownerNetworkGrant(
      { ...graph, selectors: graph.selectors.map((s) => ({ ...s, type: "web-terminal" })) },
      "one",
    ),
  ).toBeUndefined();
  expect(
    ownerNetworkGrant(
      { ...graph, selectors: graph.selectors.map((s) => ({ ...s, members: ["one"] })) },
      "one",
    ),
  ).toBeUndefined();
  expect(
    ownerNetworkGrant(
      { ...graph, nodes: graph.nodes.map((n) => ({ ...n, online: false })) },
      "one",
    ),
  ).toBeUndefined();
  expect(
    ownerNetworkGrant(
      { ...graph, nodes: graph.nodes.map((n) => ({ ...n, address: null })) },
      "one",
    ),
  ).toBeUndefined();
});
