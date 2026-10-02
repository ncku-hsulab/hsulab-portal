import { afterEach, expect, test } from "bun:test";
import { revokePasskey, unlinkIdentity } from "../src/api/client";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

test("credential removal explains the last-method guard without retrying", async () => {
  const paths: string[] = [];
  globalThis.fetch = async (path) => {
    paths.push(String(path));
    return Response.json({ error: "last_sign_in_method" }, { status: 403 });
  };
  for (const remove of [() => revokePasskey("key-1"), () => unlinkIdentity("github")]) {
    await expect(remove()).rejects.toMatchObject({
      status: 403,
      code: "last_sign_in_method",
      message: "請先驗證信箱或新增另一種可用的登入方式，才能解除最後一種登入方式。",
    });
  }
  expect(paths).toEqual([
    "/api/v1/me/passkeys/key-1/revoke",
    "/api/v1/me/identities/github/unlink",
  ]);
});
