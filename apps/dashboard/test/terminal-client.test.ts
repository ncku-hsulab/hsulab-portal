import { describe, expect, test } from "bun:test";
import { sshPublicKeyLine } from "../src/features/terminal/client/keys";
import { reasonOfDetail } from "../src/features/terminal/client/reasons";

describe("terminal client", () => {
  test("an Ed25519 key becomes the OpenSSH line ssh-keygen prints", () => {
    // RFC 8032 test 1 public key; `ssh-keygen -y` prints the same blob for it.
    const key = Uint8Array.from(
      Buffer.from("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "hex"),
    );
    const line = sshPublicKeyLine(key);
    const blob = Buffer.from(line.split(" ")[1]!, "base64");
    expect(line.startsWith("ssh-ed25519 ")).toBe(true);
    expect(blob.readUInt32BE(0)).toBe(11);
    expect(blob.subarray(4, 15).toString()).toBe("ssh-ed25519");
    expect(blob.readUInt32BE(15)).toBe(32);
    expect(Buffer.from(blob.subarray(19)).equals(Buffer.from(key))).toBe(true);
  });

  test("relay and client close details map to the page's reasons", () => {
    expect(reasonOfDetail("closed")).toBe("closed");
    expect(reasonOfDetail("browser_key_closed")).toBe("expired");
    expect(reasonOfDetail("revoked")).toBe("revoked");
    expect(reasonOfDetail("target_offline")).toBe("offline");
    expect(reasonOfDetail("host_key")).toBe("host-key");
    expect(reasonOfDetail("something_new")).toBe("refused");
    expect(reasonOfDetail(undefined)).toBe("refused");
  });
});
