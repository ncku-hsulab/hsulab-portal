import { expect, test } from "bun:test";
import type { AccountSession } from "../src/api/contract";
import { deviceEntries } from "../src/features/account/pages/sessions-page";

const now = Date.parse("2026-12-07T12:00:00Z");
const session = (
  id: string,
  device: string,
  hoursAgo: number,
  others: Partial<AccountSession> = {},
): AccountSession => ({
  id,
  authMethod: "PASSKEY",
  device,
  ipAddress: "10.70.0.33",
  createdAt: new Date(now - hoursAgo * 3_600_000).toISOString(),
  expiresAt: new Date(now + 86_400_000).toISOString(),
  current: false,
  kind: "browser",
  acceptsSignInRequests: true,
  ...others,
});

test("登入裝置: newest first, one browser at one address folded, CLI and this device apart", () => {
  const entries = deviceEntries(
    [
      session("a", "Safari · macOS", 50),
      session("cli-1", "HsuLab CLI (gpu-lab)", 3, { kind: "cli", acceptsSignInRequests: null }),
      session("cli-2", "HsuLab CLI (gpu-lab)", 30, { kind: "cli", acceptsSignInRequests: null }),
      session("here", "Safari · iOS", 1, { current: true }),
      session("b", "Safari · macOS", 5),
      session("c", "Safari · macOS", 8, { ipAddress: "140.116.1.20" }),
      session("old", "Chrome · Windows", 2, { expiresAt: new Date(now - 1).toISOString() }),
    ],
    now,
  );
  expect(entries.map((entry) => entry.sessions.map((item) => item.id))).toEqual([
    ["here"],
    ["cli-1"],
    ["b", "a"],
    ["c"],
    ["cli-2"],
  ]);
  expect(entries.map((entry) => entry.kind)).toEqual([
    "browser",
    "cli",
    "browser",
    "browser",
    "cli",
  ]);
});
