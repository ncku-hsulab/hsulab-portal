import assert from "node:assert/strict";
import test from "node:test";
import { loggedOutPage, returnApp, statusPage } from "../src/idp/pages.ts";

const portal = "https://portal.hsulab.net";

test("a failed sign-in leads back into the app it was for, with the portal second", () => {
  const html = statusPage(
    "無法完成登入",
    "請返回原應用重新開始。",
    portal,
    returnApp({ name: "HsuLab <網站>", url: "https://hsulab.net/workspace" }),
  );
  assert.match(
    html,
    /<a class="primary" href="https:\/\/hsulab.net\/workspace">回到 HsuLab &lt;網站&gt;/,
  );
  assert.match(html, /<a class="secondary" href="https:\/\/portal.hsulab.net\/">回到單一入口<\/a>/);
  assert.doesNotMatch(html, /關閉/);
});

test("without a known app the portal is the way back", () => {
  const html = statusPage("登入連結已失效", "請重新登入。", portal);
  assert.match(html, /<a class="primary" href="https:\/\/portal.hsulab.net\/">回到單一入口/);
  assert.doesNotMatch(html, /class="secondary"/);
});

test("only http(s) app addresses become links", () => {
  assert.equal(returnApp({ name: "x", url: "javascript:alert(1)" }), undefined);
  assert.equal(returnApp({ name: "x", url: "not a url" }), undefined);
  assert.equal(returnApp(null), undefined);
  assert.deepEqual(returnApp({ name: "NAS", url: "https://nas.hsulab.net" }), {
    name: "NAS",
    url: "https://nas.hsulab.net/",
  });
});

test("a finished logout offers 重新登入 at the portal and no error", () => {
  const html = loggedOutPage(portal);
  assert.match(html, /已登出/);
  assert.match(html, /<a class="primary" href="https:\/\/portal.hsulab.net\/">重新登入/);
  assert.doesNotMatch(html, /登入無法完成|登入要求無效/);
});
