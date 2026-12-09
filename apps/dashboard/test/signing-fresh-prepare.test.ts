import { describe, expect, test } from "bun:test";
import { preparedIsStale, sameReview } from "../src/features/connect/signing/fresh-prepare";
import {
  CONNECT_PASSKEY_ISSUED_WINDOW_MS,
  CONNECT_SESSION_ISSUED_WINDOW_MS,
  SESSION_PREPARED_MAX_AGE_MS,
} from "../src/features/connect/signing/freshness";

// A fake clock: the times are epoch milliseconds the test chooses.
const PREPARED_AT = Date.parse("2026-12-09T10:00:00Z");

describe("session-key signing and the review's age (Connect refuses an issuedAt older than ~2 min)", () => {
  test("a review is fresh for the first 60 seconds and stale after", () => {
    expect(SESSION_PREPARED_MAX_AGE_MS).toBe(60_000);
    expect(preparedIsStale(PREPARED_AT, PREPARED_AT)).toBe(false);
    expect(preparedIsStale(PREPARED_AT, PREPARED_AT + 59_999)).toBe(false);
    expect(preparedIsStale(PREPARED_AT, PREPARED_AT + 60_000)).toBe(false);
    expect(preparedIsStale(PREPARED_AT, PREPARED_AT + 60_001)).toBe(true);
  });

  test("a person who read for three minutes gets a fresh review before the session signs", () => {
    const readFor = PREPARED_AT + 3 * 60_000;
    expect(preparedIsStale(PREPARED_AT, readFor)).toBe(true);
  });

  test("identical review lines sign the fresh input; any change needs a new review", () => {
    const before = ["將 Alice 加入管理員", "變更者 Bob", "不會改變其他設定"];
    expect(sameReview(before, [...before])).toBe(true);
    expect(sameReview(before, [...before, "注意"])).toBe(false);
    expect(sameReview(before, ["將 Carol 加入管理員", "變更者 Bob", "不會改變其他設定"])).toBe(
      false,
    );
    expect(sameReview(before, [before[1]!, before[0]!, before[2]!])).toBe(false);
  });
});

// Connect's windows (hsulab-connect): passkey-signed documents 5 min, session-key-signed documents 2 min.
// The review margin must sit inside the session window, or a fresh-looking review would be refused.
test("freshness constants match Connect and keep the review margin inside the session window", () => {
  expect(CONNECT_PASSKEY_ISSUED_WINDOW_MS).toBe(5 * 60_000);
  expect(CONNECT_SESSION_ISSUED_WINDOW_MS).toBe(2 * 60_000);
  expect(SESSION_PREPARED_MAX_AGE_MS).toBeLessThan(CONNECT_SESSION_ISSUED_WINDOW_MS);
});
