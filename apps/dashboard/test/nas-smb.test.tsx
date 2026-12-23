import { expect, test } from "bun:test";
import { GENERATED_LENGTH, passwordCharsets, randomPassword } from "../src/features/nas/password";
import {
  detectDesktopOs,
  detectHandheld,
  parseSmbPath,
  smbUrl,
  uncPath,
} from "../src/features/nas/smb";
import {
  fromBase64Url,
  openPassword,
  randomBytes,
  sealPassword,
  toBase64Url,
} from "../src/features/nas/vault-crypto";

test("desktop system comes from client hints first, then the user agent", () => {
  const ua = {
    windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131",
    mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Safari/605",
    ubuntu: "Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0",
  };
  expect(detectDesktopOs(ua.windows)).toBe("windows");
  expect(detectDesktopOs(ua.mac)).toBe("macos");
  expect(detectDesktopOs(ua.ubuntu)).toBe("linux");
  expect(detectDesktopOs(ua.windows, "macOS")).toBe("macos");
  expect(detectDesktopOs(ua.mac, "Linux")).toBe("macos");
  expect(detectDesktopOs("")).toBe("windows");
});

test("phones and tablets are told apart from computers", () => {
  const mac = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605";
  const linux = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131";
  expect(detectHandheld("Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X)", 5)).toBe("ios");
  // An iPad asks for desktop pages as a Mac with a touch screen.
  expect(detectHandheld(mac, 5)).toBe("ios");
  expect(detectHandheld(mac, 0)).toBeNull();
  expect(detectHandheld("Mozilla/5.0 (Linux; Android 15; Pixel 8) Mobile", 5)).toBe("other");
  // An Android tablet asking for the desktop page says so only in its client hints.
  expect(detectHandheld(linux, 5, "Android")).toBe("other");
  expect(detectHandheld(linux, 10, "Linux")).toBeNull();
  expect(detectHandheld("Mozilla/5.0 (Windows NT 10.0; Win64; x64)", 10, "Windows")).toBeNull();
});

test("folder names with spaces or Chinese are encoded in smb:// and kept in a UNC path", () => {
  const at = (share: string, host = "10.70.0.46") => ({ host, share });
  expect(smbUrl(at("資料 集"))).toBe("smb://10.70.0.46/%E8%B3%87%E6%96%99%20%E9%9B%86");
  expect(uncPath(at("資料 集"))).toBe("\\\\10.70.0.46\\資料 集");
  expect(smbUrl(at("a#b&c%2F@d;e"))).toBe("smb://10.70.0.46/a%23b%26c%252F%40d%3Be");
  expect(new URL(smbUrl(at("a#b&c%2F@d;e"))!).host).toBe("10.70.0.46");
});

test("a name that could change the address gets none", () => {
  const names = ["", ".", "..", "a/b", "a\\b", "../x", "a?b", "a:b", 'a"b', "a<b", "a|b", "a*b"];
  names.push(" a", "a ", "a\nb", "a\0b", "a\u202eb", "a\u200bb", "a\ud800", "x".repeat(81));
  for (const share of names) {
    expect(smbUrl({ host: "nas.example.test", share }), JSON.stringify(share)).toBeNull();
    expect(uncPath({ host: "nas.example.test", share }), JSON.stringify(share)).toBeNull();
  }
  for (const host of ["", "a b", "user@nas", "nas:445", "nas/x", "nas%2f", "-nas", "[::1]"]) {
    expect(smbUrl({ host, share: "home" }), host).toBeNull();
    expect(uncPath({ host, share: "home" }), host).toBeNull();
  }
});

test("SMB paths become the address each system takes", () => {
  const target = parseSmbPath("\\\\10.70.0.46\\home");
  expect(target).toEqual({ host: "10.70.0.46", share: "home" });
  expect(parseSmbPath("smb://10.70.0.46/home")).toBeNull();
  expect(parseSmbPath("\\\\host")).toBeNull();
  expect(uncPath(target!)).toBe("\\\\10.70.0.46\\home");
  expect(smbUrl(target!)).toBe("smb://10.70.0.46/home");
});

test("generated passwords have the length, alphabet and every class", () => {
  const alphabet = passwordCharsets.join("");
  for (let i = 0; i < 200; i++) {
    const value = randomPassword();
    expect(value).toHaveLength(GENERATED_LENGTH);
    expect([...value].every((char) => alphabet.includes(char))).toBe(true);
    for (const chars of passwordCharsets)
      expect([...value].some((char) => chars.includes(char))).toBe(true);
  }
  // Bytes at or above the unbiased limit are skipped rather than folded.
  let calls = 0;
  const value = randomPassword((bytes) => {
    calls++;
    bytes.fill(calls === 1 ? 255 : 0);
    if (calls > 1) for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7 + calls) % 66;
    return bytes;
  });
  expect(calls).toBeGreaterThan(1);
  expect(value).toHaveLength(GENERATED_LENGTH);
});

test("encrypted copy opens only with the same Passkey PRF output, user and credential", async () => {
  const prfOutput = randomBytes(32);
  const prfSalt = randomBytes(32);
  const userId = "11111111-1111-4111-8111-111111111111";
  const sealed = await sealPassword({
    password: "Correct-Horse-Battery-9!",
    userId,
    credentialId: "cred-a",
    prfOutput,
    prfSalt,
  });
  expect(fromBase64Url(sealed.iv)).toHaveLength(12);
  expect(fromBase64Url(sealed.prfSalt)).toEqual(prfSalt);
  expect(fromBase64Url(sealed.wrappedKey)).toHaveLength(48);
  expect(sealed.ciphertext).not.toContain("Correct");
  const opened = await openPassword(sealed, { userId, credentialId: "cred-a", prfOutput });
  expect(opened).toBe("Correct-Horse-Battery-9!");
  await expect(
    openPassword(sealed, { userId, credentialId: "cred-a", prfOutput: randomBytes(32) }),
  ).rejects.toThrow();
  await expect(
    openPassword(sealed, { userId, credentialId: "cred-b", prfOutput }),
  ).rejects.toThrow();
  await expect(
    openPassword(sealed, {
      userId: "22222222-2222-4222-8222-222222222222",
      credentialId: "cred-a",
      prfOutput,
    }),
  ).rejects.toThrow();
  const tampered = fromBase64Url(sealed.ciphertext);
  tampered[0]! ^= 1;
  await expect(
    openPassword(
      { ...sealed, ciphertext: toBase64Url(tampered) },
      { userId, credentialId: "cred-a", prfOutput },
    ),
  ).rejects.toThrow();
});
