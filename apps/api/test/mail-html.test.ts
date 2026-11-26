import assert from "node:assert/strict";
import test from "node:test";
import { sanitizeMailHtml } from "../src/features/mailbox/mail-html.ts";
import { htmlText } from "../src/features/mailbox/storage.ts";

test("mail HTML keeps layout and drops everything that runs or loads", () => {
  const { html, remoteBlocked } = sanitizeMailHtml(`<!doctype html><html><head>
    <style>@import url(https://x.example/a.css); .a{color:red;background:url(https://t.example/p.gif)}</style>
    <script>alert(1)</script><meta http-equiv="refresh" content="0;url=https://evil.example"><base href="https://evil.example/">
    </head><body onload="alert(1)">
    <table bgcolor="#fff" cellpadding="4"><tr><td class="a" style="color:blue;background-image:url('https://t.example/x')">Hi</td></tr></table>
    <img src="https://t.example/pixel.gif" onerror="alert(1)"><img src="data:image/png;base64,iVBORw0KGgo=">
    <a href="javascript:alert(1)">bad</a><a href="https://ok.example/x">ok</a><a href="mailto:a@b.example">mail</a>
    <iframe src="https://evil.example"></iframe><form action="https://evil.example"><input name="p"></form>
    <svg><script>alert(1)</script></svg><div srcdoc="<script>">x</div><p id="clobber">t</p>
    </body></html>`);
  assert.ok(html);
  for (const bad of [
    "<script",
    "onload",
    "onerror",
    "javascript:",
    "<iframe",
    "<form",
    "<input",
    "<svg",
    "<meta",
    "<base",
    "srcdoc",
    "t.example",
    "x.example",
    "@import",
    'id="clobber"',
  ])
    assert.ok(!html.includes(bad), `removed ${bad}`);
  assert.ok(html.includes('bgcolor="#fff"'), "table layout attributes kept");
  assert.ok(html.includes("color:blue"), "inline styles kept");
  assert.ok(html.includes(".a{color:red"), "style blocks kept");
  assert.ok(html.includes("data:image/png;base64"), "inline images kept");
  assert.ok(
    html.includes(
      '<a href="https://ok.example/x" target="_blank" rel="noopener noreferrer nofollow">',
    ),
  );
  assert.ok(html.includes('href="mailto:a@b.example"'));
  assert.ok(html.includes(">bad</a>") && !/<a href="javascript/.test(html));
  assert.equal(remoteBlocked, true);
});

test("plain mail HTML reports nothing blocked", () => {
  const result = sanitizeMailHtml("<p>Hello <b>there</b></p>");
  assert.equal(result.html, "<p>Hello <b>there</b></p>");
  assert.equal(result.remoteBlocked, false);
});

test("text projection skips doctype, comments and head", () => {
  assert.equal(
    htmlText(
      '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0"><html><head><title>T</title></head><body><!--[if mso]><x><![endif]--><p>Body</p></body></html>',
    ).trim(),
    "Body",
  );
});
