import { expect, test } from "bun:test";
import {
  graphOf,
  portLabel,
  portWords,
  sshRule,
  type NetworkSnapshot,
} from "../src/features/connect/network/model";
import { requestable } from "../src/features/connect/network/page";
import { connectPath, parseConnectView, consolePath } from "../src/features/connect/views";

const node = (id: string, owner: string) => ({
  id,
  owner,
  kind: "PERSONAL" as const,
  name: id,
  address: null,
  canOpen: false,
  online: true,
});
test("Network routing round trips in both scopes", () => {
  for (const base of ["/connect", "/admin/connect"] as const) {
    const path = base + "/network";
    const view = parseConnectView(path, "", base);
    expect(view.name).toBe("network");
    expect(base === "/connect" ? connectPath(view) : consolePath(view)).toBe(path);
  }
});
test("show only allowed directions, never infer a reverse path from a membership", () => {
  const network: NetworkSnapshot = {
    nodes: [node("one", "a"), node("two", "a"), node("three", "b")],
    selectors: [{ id: "1", type: "user", members: ["one", "two", "three"], label: "member" }],
    grants: [
      { to: "one", selector: "1", ports: "all", ssh: false },
      { to: "three", selector: "1", ports: [], ssh: false },
    ],
  };
  expect(graphOf(network).links).toEqual([
    { from: "three", to: "one", ports: portLabel("all"), via: "member", ssh: "closed" },
  ]);
});
test("large groups expand just the chosen machine's inbound and outbound links", () => {
  const nodes = Array.from({ length: 1000 }, (_, i) => node(String(i), "a"));
  const graph = graphOf({
    nodes,
    selectors: [{ id: "1", type: "group", members: nodes.map((n) => n.id), label: "lab" }],
    grants: nodes.map((n) => ({ to: n.id, selector: "1", ports: "all", ssh: false })),
  });
  expect(graph.links).toHaveLength(0);
  expect(graph.linksFor?.("7")).toHaveLength(1998);
});

test("a rule's ports read as a few words, and port 22 alone does not mean SSH", () => {
  const tcp = (from: number, to = from) => ({ proto: "TCP" as const, from, to });
  expect(portWords([tcp(8080), { proto: "UDP", from: 53, to: 53 }, tcp(9000, 9010)])).toBe(
    "連接埠 8080、9000–9010、UDP 53",
  );
  expect(portWords("all")).toBe("所有連接埠");
  expect(sshRule({ ports: [tcp(20, 25)], ssh: false })).toBe("closed");
  expect(sshRule({ ports: "all", ssh: true })).toBe("open");
  expect(sshRule({ ports: [{ proto: "UDP", from: 22, to: 22 }], ssh: false })).toBeNull();
});
test("access is asked for only from one's own computer, to a lab machine with something left to ask", () => {
  const machine = (id: string, more: object) =>
    ({ id, kind: "LAB", mine: false, canSign: false, permissions: [], ...more }) as never;
  const machines = [
    machine("laptop", { kind: "PERSONAL", mine: true }),
    machine("gpu", {}),
    machine("full", { permissions: ["VIEW", "FORWARD", "SSH"] }),
    machine("managed", { canSign: true }),
    machine("friend", { kind: "PERSONAL" }),
  ];
  expect(requestable(machines, "laptop", "gpu")?.id).toBe("gpu");
  for (const to of ["full", "managed", "friend"])
    expect(requestable(machines, "laptop", to)).toBeUndefined();
  expect(requestable(machines, "friend", "gpu")).toBeUndefined();
});
