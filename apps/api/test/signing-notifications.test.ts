import assert from "node:assert/strict";
import test from "node:test";
import {
  connectSessionSigned,
  connectSigningRequest,
  connectTopics,
  renderStored,
} from "../src/features/notifications/catalog.ts";
import { topicChannelEnabled } from "../src/features/notifications/topics.ts";

const context = { actorName: null, timeZone: "Asia/Taipei" };
const requestId = "6f1c1e8e-3c55-4b8f-9d8e-0a1b2c3d4e5f";
const sid = "0b9f7a62-6a7d-4c43-9a4b-6f7e8d9c0a1b";

test("Connect may send both signing topics through P3", () => {
  assert.equal(connectTopics.get("connect.session_signed")?.topic, connectSessionSigned);
  assert.equal(connectTopics.get("connect.signing_request")?.topic, connectSigningRequest);
});

test("connect.session_signed: strict data, one short line", () => {
  const data = connectSessionSigned.data.parse({
    deviceLabel: "Safari · MacBook",
    documentKind: "machine-policy",
    machineName: "gpu-01",
    highRisk: true,
  });
  const text = connectSessionSigned.render(data, context);
  assert.equal(text.title, "Safari · MacBook 剛簽署了變更");
  assert.equal(text.body, "gpu-01 的存取設定（高風險）。不是你，請撤銷這個裝置。");
  assert.equal(connectSessionSigned.url({ type: "x", id: "y" }, data), "/security/sessions");
  for (const bad of [
    { deviceLabel: "x", documentKind: "device-link", highRisk: false },
    { deviceLabel: "", documentKind: "other", highRisk: false },
    { deviceLabel: "a\nb", documentKind: "other", highRisk: false },
    { deviceLabel: "x", documentKind: "other", highRisk: "yes" },
    { deviceLabel: "x", documentKind: "other", highRisk: false, machineName: "GPU 01" },
    { deviceLabel: "x", documentKind: "other", highRisk: false, extra: 1 },
  ])
    assert.equal(connectSessionSigned.data.safeParse(bad).success, false, JSON.stringify(bad));
});

test("security prompts always reach the bell and devices, never email", () => {
  for (const topic of [connectSessionSigned, connectSigningRequest]) {
    assert.equal(topic.category, "security");
    assert.equal(topicChannelEnabled(topic, "inbox", { inbox: false }), true);
    assert.equal(topicChannelEnabled(topic, "push", { push: false }), true);
    assert.equal(topicChannelEnabled(topic, "email", { email: true }), false);
  }
});

test("connect.signing_request opens the approval page and skips the requesting session", () => {
  const row = {
    topic: connectSigningRequest.key,
    subjectType: "connect_signing_request",
    subjectId: requestId,
    data: { requestId, deviceLabel: "Chrome · 實驗室電腦", documentKind: "other", excludeSid: sid },
  };
  const rendered = renderStored(row, context);
  assert.ok(rendered);
  assert.equal(rendered.title, "核准「Chrome · 實驗室電腦」的簽署？");
  assert.equal(rendered.skipSession, sid);
  assert.equal(rendered.tag, `connect.signing_request:${requestId}`);
  assert.equal(
    connectSigningRequest.url(
      { type: "connect_signing_request", id: requestId },
      connectSigningRequest.data.parse(row.data),
    ),
    `/connect/approve/${requestId}`,
  );
  assert.deepEqual(connectSigningRequest.remoteActions, { view: { title: "查看", kind: "open" } });
  assert.equal(connectSigningRequest.actions, undefined, "nothing is approved server-side");
  assert.equal(
    connectSigningRequest.data.safeParse({ ...row.data, excludeSid: "not-a-session" }).success,
    false,
  );
  assert.equal(
    connectSigningRequest.data.safeParse({ ...row.data, requestId: "x" }).success,
    false,
  );
});
