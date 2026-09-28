import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const schemaDir = join(
  dirname(require.resolve("@authenio/samlify-validate-with-xmllint")),
  "schemas",
);
const schema = join(schemaDir, "saml-schema-protocol-2.0.xsd");

export function validateSamlXml(xml: string): Promise<string> {
  if (Buffer.byteLength(xml) > 65_536 || /<!DOCTYPE|<!ENTITY/i.test(xml))
    return Promise.reject(new Error("Invalid SAML XML"));
  return new Promise((resolve, reject) => {
    const child = spawn("xmllint", ["--nonet", "--noout", "--schema", schema, "-"], {
      cwd: schemaDir,
      stdio: ["pipe", "ignore", "ignore"],
    });
    const timer = setTimeout(() => child.kill(), 3_000);
    child.once("error", () => {
      clearTimeout(timer);
      reject(new Error("SAML XML validator unavailable"));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code === 0) resolve("VALID");
      else reject(new Error("Invalid SAML XML"));
    });
    child.stdin.end(xml);
  });
}
