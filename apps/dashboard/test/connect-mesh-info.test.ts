import { expect, test } from "bun:test";
import { machineNetwork } from "../src/features/connect/machines/mesh-info";
import type { NetworkSnapshot } from "../src/features/connect/network/model";

const graph: NetworkSnapshot = {
  nodes: [
    {
      id: "gpu",
      name: "gpu-lab",
      owner: "owner",
      kind: "PERSONAL",
      address: "10.77.1.5",
      online: true,
      canOpen: true,
    },
    {
      id: "legacy",
      name: "legacy",
      owner: "",
      kind: "LAB",
      address: null,
      online: false,
      canOpen: false,
    },
  ],
  selectors: [
    { id: "1", type: "group", label: "運算", members: ["box"] },
    { id: "2", type: "owner-machines", label: "同帳號", members: ["gpu", "laptop"] },
    { id: "3", type: "user", label: "sam", members: ["other"] },
    { id: "4", type: "gateway", label: "網址閘道", members: ["gateway"] },
    { id: "5", type: "web-terminal", label: "網頁終端機", members: ["web-terminal"] },
  ],
  grants: [
    { to: "gpu", selector: "1", ports: [{ proto: "UDP", from: 22, to: 23 }], ssh: false },
    { to: "gpu", selector: "2", ports: "all", ssh: false },
    { to: "gpu", selector: "3", ports: [], ssh: false },
    { to: "gpu", selector: "4", ports: [{ proto: "TCP", from: 8080, to: 8080 }], ssh: false },
    { to: "gpu", selector: "5", ports: [{ proto: "TCP", from: 22, to: 22 }], ssh: true },
    { to: "legacy", selector: "2", ports: "all", ssh: true },
  ],
};

test("machine details use a signed Mesh address and the machine DNS name, never the service name", () => {
  const details = machineNetwork(graph, "gpu");
  expect(details?.address).toBe("10.77.1.5");
  expect(details?.name).toBe("gpu-lab.hsulab.internal");
  expect(machineNetwork(graph, "legacy")).toBeNull();
  expect(machineNetwork(graph, "unknown")).toBeNull();
});

test("show incoming sources and separate SSH login from a network wildcard", () => {
  const rules = machineNetwork(graph, "gpu")!.rules;
  expect(rules).toHaveLength(5);
  expect(rules[0]).toMatchObject({ wildcard: true, ssh: "SSH 需要另外開放" });
  expect(rules[0]?.ports).toContain("TCP");
  expect(rules[0]?.ports).toContain("UDP");
  expect(rules[0]?.ports).toContain("ping");
  expect(rules[1]?.label).toContain("運算");
  expect(rules[1]?.ports).toContain("UDP");
  expect(rules[1]?.ssh).toBeUndefined();
  expect(rules[2]?.ports).toContain("狀態");
  expect(rules[3]?.ports).toContain("8080");
  expect(rules[3]?.label).toBe("對外網址");
  expect(rules[4]).toMatchObject({ label: "網頁終端機", ssh: "可用 SSH" });
});
