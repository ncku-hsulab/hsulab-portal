import { expect, test } from "bun:test";
import {
  arrange,
  direction,
  orderedNodes,
  pageNodes,
  pageSize,
  visibleConnections,
  pairKey,
  type MapNode,
  type MapTraffic,
  type MapLink,
} from "../src/features/connect/network/map-model";

function node(id: string, online = true): MapNode {
  return { id, name: id, kind: "PERSONAL", owner: "member", address: null, online };
}
const a = node("a"),
  b = node("b");
const grant: MapLink = { from: "a", to: "b", via: "測試成員", ports: "TCP 8000", ssh: null };
const sample: MapTraffic = {
  from: "a",
  to: "b",
  path: "lan",
  txBps: 50,
  rxBps: 12,
  txBytes: 300,
  rxBytes: 80,
  at: "2026-12-14T00:01:00Z",
};

test("reply traffic does not create a reverse grant or invent a reverse path", () => {
  const pairs = visibleConnections([a, b], [grant], [sample]);
  const link = pairs.get(pairKey("b", "a"));
  expect(direction(link, "a").grants).toEqual([grant]);
  expect(direction(link, "b")).toMatchObject({ grants: [], path: "unknown", bps: 12, bytes: 80 });
});

test("each direction uses its own report without adding mirrored bytes", () => {
  const reverse: MapTraffic = {
    ...sample,
    from: "b",
    to: "a",
    path: "relay",
    txBps: 10,
    rxBps: 49,
    txBytes: 72,
    rxBytes: 295,
  };
  const pairs = visibleConnections(
    [a, b],
    [grant, { ...grant, from: "b", to: "a", ssh: "open" }],
    [reverse, sample, { ...sample, at: "2026-12-14T00:00:00Z", txBytes: 1 }],
  );
  expect(pairs.size).toBe(1);
  const link = pairs.get(pairKey("a", "b"));
  expect(direction(link, "a")).toMatchObject({ path: "lan", bytes: 300, bps: 50 });
  expect(direction(link, "b")).toMatchObject({ path: "relay", bytes: 72, bps: 10 });
  expect(direction(link, "b").grants[0].ssh).toBe("open");
});

test("a sample never implies a grant and disappearing endpoints clear traffic", () => {
  const report = visibleConnections([a, b], [], [sample]).get(pairKey("a", "b"));
  expect(direction(report, "a")).toMatchObject({ grants: [], bps: 50 });
  expect(visibleConnections([a, node("b", false)], [], [sample]).size).toBe(0);
  expect(visibleConnections([a], [grant], [sample]).size).toBe(0);
  const offline = visibleConnections([a, node("b", false)], [grant], [sample]).get(
    pairKey("a", "b"),
  );
  expect(direction(offline, "a").grants).toEqual([grant]);
  expect(direction(offline, "a").bps).toBeUndefined();
});

test("a thousand machines stay reachable and chosen endpoints survive paging", () => {
  const all = orderedNodes(Array.from({ length: 1000 }, (_, i) => node("host" + i)));
  const links = all.slice(1).map((n) => ({ ...grant, from: all[0].id, to: n.id }));
  const seen = new Set<string>();
  for (let i = 0; i < Math.ceil(all.length / pageSize); i++) {
    const visible = pageNodes(all, i, [all[0], all[999]]);
    expect(visible.length).toBeLessThanOrEqual(pageSize + 2);
    for (const n of visible) seen.add(n.id);
    const pairs = visibleConnections(visible, links, [], all[0].id);
    expect(pairs.size).toBe(visible.length - 1);
    expect(pairs.has(pairKey(all[0].id, all[999].id))).toBe(true);
    const { points, height } = arrange(visible);
    expect(points.size).toBe(visible.length);
    expect(new Set([...points.values()].map((p) => p.right + "/" + p.y)).size).toBe(points.size);
    expect([...points.values()].every((p) => p.y + 32 <= height)).toBe(true);
  }
  expect(seen.size).toBe(1000);
});
