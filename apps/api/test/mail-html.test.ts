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

/** The former regex chain, kept here as the reference for ordinary input. */
function regexStripped(html: string) {
  return htmlText(
    html
      .slice(0, 500_000)
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<!doctype[^>]*>/gi, "")
      .replace(/<head\b[\s\S]*?<\/head>/gi, ""),
  );
}

test("text projection strips spans exactly as the former regexes did", () => {
  for (const html of [
    "<p>a</p><!-- one --><p>b</p><!-- two -->c",
    "<!--unclosed <p>kept</p>",
    "<!----><!--->x-->y",
    "<!DOCTYPE html><!doctype x>z<!DocType",
    "<HEAD><title>t</title></Head><p>body</p><header>keep</header>",
    "<head>a</head>b<head>c</head>d<head>open",
    "<!-- <head> -->x</head>y",
    "<head><!-- </head> -->z</head>w",
  ])
    assert.equal(htmlText(html), regexStripped(html), html);
});

test("text projection stays linear on unclosed comments, doctypes and heads", () => {
  for (const html of [
    "<!--".repeat(125_000),
    "<head".repeat(100_000),
    "<!doctype".repeat(56_000),
    `${"<!--a-->".repeat(30_000)}${"<head ".repeat(60_000)}`,
  ]) {
    const started = performance.now();
    htmlText(html);
    assert.ok(performance.now() - started < 200, `took ${performance.now() - started}ms`);
  }
});
