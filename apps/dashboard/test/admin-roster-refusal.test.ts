import { expect, test } from "bun:test";
import { rosterRefusalMessage } from "../src/features/connect/api/admin-roster";

test("a version that still needs another administrator's signature says so in one line", () => {
  expect(rosterRefusalMessage("roster_threshold_unmet")).toBe("還需要另一位管理員確認。");
});

test("other roster refusals keep their own message", () => {
  expect(rosterRefusalMessage("roster_chain_invalid")).toBeUndefined();
  expect(rosterRefusalMessage(undefined)).toBeUndefined();
});
