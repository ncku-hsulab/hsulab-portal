import assert from "node:assert/strict";
import test from "node:test";
import { catalog } from "../src/features/notifications/catalog.ts";

const machineId = "5f0c2b8e-1a2b-4c3d-8e9f-0a1b2c3d4e5f";
const changeId = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d";
const subject = { type: "connect_machine", id: machineId };
const context = { actorName: null, timeZone: "Asia/Taipei" };

function topic(key: string) {
  const found = catalog.get(key);
  assert.ok(found, `${key} is in the catalog`);
  return found;
}

test("the three authority topics are accepted by Portal", () => {
  for (const key of [
    "connect.authority_offered",
    "connect.authority_decided",
    "connect.machine_became_lab",
  ])
    assert.ok(catalog.has(key), key);
});

test("an offer names the machine and links to the requests inbox", () => {
  const offered = topic("connect.authority_offered");
  const data = offered.data.parse({
    changeId,
    machineId,
    machineName: "gpu1",
    proposerUserId: machineId,
    previousOwner: "keep",
  });
  const rendered = offered.render(data, context);
  assert.equal(rendered.title, "gpu1 要轉交給你");
  assert.equal(rendered.body, "請到 Connect 檢視，接受或拒絕。");
  assert.equal(offered.url(subject, data), "/connect/requests");
  assert.equal(offered.tag?.(subject, data), `connect.authority:${changeId}`);
});

test("a decision tells the proposer what happened, and links to the machine", () => {
  const decided = topic("connect.authority_decided");
  const base = { changeId, machineId, machineName: "gpu1", targetUserId: machineId };
  const accepted = decided.data.parse({ ...base, status: "ACCEPTED" });
  assert.equal(decided.render(accepted, context).title, "gpu1 的轉交已被接受");
  assert.equal(decided.url(subject, accepted), "/connect/m/gpu1");
  const declined = decided.data.parse({ ...base, status: "DECLINED" });
  assert.equal(decided.render(declined, context).title, "gpu1 的轉交已被拒絕");
  assert.throws(() => decided.data.parse({ ...base, status: "APPLIED" }));
});

test("a machine that became a lab opens in the administrator's console", () => {
  const lab = topic("connect.machine_became_lab");
  const data = lab.data.parse({ machineId, machineName: "gpu1" });
  assert.equal(lab.render(data, context).title, "gpu1 已成為實驗室機器");
  assert.equal(lab.url(subject, data), "/admin/connect/m/gpu1");
});
