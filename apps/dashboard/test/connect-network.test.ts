import { expect, test } from "bun:test";
import { graphOf, portLabel, type NetworkSnapshot } from "../src/features/connect/network/model";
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
    { from: "three", to: "one", ports: portLabel("all"), via: "member", ssh: false },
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
