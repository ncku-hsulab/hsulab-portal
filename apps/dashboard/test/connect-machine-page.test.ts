import { describe, expect, test } from "bun:test";
import { classifyAddress, sortAddresses } from "../src/features/connect/machines/addresses";

describe("machine addresses", () => {
  test("names the network when the address shows it", () => {
    expect(classifyAddress("10.70.20.5").kind).toBe("lan");
    expect(classifyAddress("192.168.1.23").kind).toBe("lan");
    expect(classifyAddress("172.20.0.1").kind).toBe("lan");
    expect(classifyAddress("100.96.12.5").kind).toBe("vpn");
    expect(classifyAddress("140.116.0.5").kind).toBe("public");
    expect(classifyAddress("169.254.3.4").kind).toBe("link-local");
    expect(classifyAddress("fe80::1%en0")).toMatchObject({ family: 6, kind: "link-local" });
    expect(classifyAddress("fdec:19e3::5").kind).toBe("lan");
    expect(classifyAddress("2001:db8::1").kind).toBe("public");
    expect(classifyAddress("10.0.0.1/24").address).toBe("10.0.0.1");
  });

  test("IPv4 first, LAN before public, link-local last, duplicates once", () => {
    const sorted = sortAddresses([
      "fe80::1",
      "2001:db8::1",
      "140.116.0.5",
      "fdec::5",
      "10.70.20.5",
      "10.70.20.5",
    ]).map((item) => item.address);
    expect(sorted).toEqual(["10.70.20.5", "140.116.0.5", "fdec::5", "2001:db8::1", "fe80::1"]);
  });
});
