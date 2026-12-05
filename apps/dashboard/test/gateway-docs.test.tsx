import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { loadDocs } from "../docs-check";
import { redirectFor } from "../src/app/routes";
import { embeds } from "../src/features/docs/diagrams/embeds";
import { noTours } from "../src/features/docs/tours";
import { TopicView } from "../src/features/docs/ui/topic-view";
import { samples } from "../src/features/integration-docs/reference";

const example = (file: string) =>
  readFileSync(
    new URL(`../../../examples/gateway-identity/${file}`, import.meta.url),
    "utf8",
  ).trim();

test("應用整合 moved to 說明 › 閘道身分標頭; its old address still works", () => {
  expect(redirectFor("/docs/gateway", ["member"])).toBe("/docs/gateway-identity");
  expect(redirectFor("/docs/gateway-identity", ["member"])).toBeNull();
});

test("閘道身分標頭 renders both layers, its sections and the tested code samples", () => {
  const docs = loadDocs();
  const topic = docs.topic("gateway-identity")!;
  const html = renderToStaticMarkup(
    <TopicView topic={topic} source={docs} embeds={embeds} tours={noTours} />,
  );
  for (const title of ["快速理解", "技術細節", "收到的標頭", "驗證簽章", "Claims", "疑難排解"])
    expect(html).toContain(title);
  for (const id of ["headers", "claims", "examples", "troubleshooting"])
    expect(html).toContain(`href="#${id}"`);
  for (const name of ["X-HsuLab-Identity", "X-Auth-Request-Kind", "email_verified", "token_kind"])
    expect(html).toContain(name);
  expect(html).toContain("https://portal.hsulab.net/.well-known/hsulab-gateway-keys.json");
  expect(html).toContain('href="https://example.apps.hsulab.net/"');
  // The first tab (Node.js) is shown; its code is the tested example, escaped.
  expect(html).toContain('role="tablist"');
  expect(html).toContain("createRemoteJWKSet");
  expect(html).not.toContain("<script");
});

test("the code samples are the files the API test suite runs", () => {
  const byValue = Object.fromEntries(samples.map((sample) => [sample.value, sample.code]));
  expect(byValue.node).toBe(example("verify-node.mjs"));
  expect(byValue.python).toBe(example("verify.py"));
  expect(byValue.go).toBe(example("verify.go"));
  expect(byValue.curl).toContain("/api/whoami");
});
