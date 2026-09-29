import { readFile, writeFile } from "node:fs/promises";
import openapiTS, { astToString } from "openapi-typescript";
import type { OpenAPI3 } from "openapi-typescript";
import { createApp } from "../app.ts";
import { readConfig } from "../lib/config.ts";
import { createDb } from "../lib/db.ts";

const config = readConfig({
  DATABASE_URL: "postgresql://localhost:5432/portal_schema",
  PUBLIC_ORIGIN: "http://127.0.0.1:5173",
  OTP_SECRET: "01234567890123456789012345678901",
});
const app = createApp({
  db: createDb(config.DATABASE_URL),
  config,
  mailer: { async sendCode() {}, async sendNotice() {} },
});
const response = await app.request("/api/openapi.json");
if (!response.ok) throw new Error("OpenAPI generation failed");
const document: unknown = await response.json();
if (!document || typeof document !== "object" || !("openapi" in document))
  throw new Error("Invalid OpenAPI document");
const definitions = astToString(await openapiTS(document as OpenAPI3));
const outputs = [
  [new URL("../../openapi.json", import.meta.url), `${JSON.stringify(document, null, 2)}\n`],
  [new URL("../../../dashboard/src/api/schema.gen.ts", import.meta.url), definitions],
] as const;
if (process.argv.includes("--check")) {
  for (const [path, expected] of outputs) {
    const actual = await readFile(path, "utf8").catch(() => "");
    if (actual !== expected) throw new Error(`${path.pathname} is stale; run bun run openapi`);
  }
  process.stdout.write("OpenAPI schema and dashboard types are current.\n");
} else {
  await Promise.all(outputs.map(([path, contents]) => writeFile(path, contents)));
  process.stdout.write("Generated API schema and dashboard types.\n");
}
