import { describe, expect, test } from "bun:test";
import { parseTerminalParams, terminalUrl } from "../src/features/terminal/url";

describe("terminal back URL", () => {
  test("any page of the same machine is a valid way back", () => {
    for (const back of [
      "/connect/m/gpu1/services",
      "/admin/connect/m/gpu1/access",
      "/connect/m/gpu1/services/jupyter",
    ]) {
      const params = parseTerminalParams(`?machine=gpu1&back=${encodeURIComponent(back)}`);
      expect(params?.back).toBe(back);
      expect(terminalUrl({ machine: "gpu1", back })).toContain("back=");
    }
  });

  test("other origins, other machines and odd paths fall back to the SSH page", () => {
    for (const back of [
      "https://evil.example/connect/m/gpu1/ssh",
      "//evil.example/connect/m/gpu1/ssh",
      "/connect/m/other/ssh",
      "/connect/m/gpu1/../../admin",
      "/connect/m/gpu1/ssh?x=1",
      "/settings",
    ]) {
      expect(parseTerminalParams(`?machine=gpu1&back=${encodeURIComponent(back)}`)?.back).toBe(
        "/connect/m/gpu1/ssh",
      );
    }
  });
});
