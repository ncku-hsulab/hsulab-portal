import { describe, expect, test } from "bun:test";
import { daemonAcceptsSession } from "../src/features/connect/session/daemon-gate";

describe("browser signatures need a daemon that verifies them (PROTOCOL.md 12.3)", () => {
  test("from 0.1.10 on", () => {
    expect(daemonAcceptsSession("0.1.10")).toBe(true);
    expect(daemonAcceptsSession("v0.1.11")).toBe(true);
    expect(daemonAcceptsSession("0.2.0")).toBe(true);
    expect(daemonAcceptsSession("1.0.0+build.7")).toBe(true);
  });
  test("older, a pre-release of the minimum, unknown or malformed: a Passkey signs", () => {
    expect(daemonAcceptsSession("0.1.9")).toBe(false);
    expect(daemonAcceptsSession("0.1.10-rc.1")).toBe(false);
    expect(daemonAcceptsSession(null)).toBe(false);
    expect(daemonAcceptsSession("")).toBe(false);
    expect(daemonAcceptsSession("dev")).toBe(false);
  });
});
