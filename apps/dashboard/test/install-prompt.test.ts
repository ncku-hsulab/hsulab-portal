import { expect, test } from "bun:test";
import {
  installDismissedKey,
  installOffer,
  installPlatform,
  isIosSafari,
  readInstallDismissed,
  writeInstallDismissed,
} from "../src/features/install/install";

const iphoneSafari =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const iphoneChrome =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1";
const ipad =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
const android =
  "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

test("only phones and tablets are offered an install", () => {
  expect(installPlatform(iphoneSafari, 5)).toBe("ios");
  // iPadOS reports a Mac; touch points tell them apart.
  expect(installPlatform(ipad, 5)).toBe("ios");
  expect(installPlatform(ipad, 0)).toBe("other");
  expect(installPlatform(android, 5)).toBe("android");
  expect(isIosSafari(iphoneSafari)).toBe(true);
  expect(isIosSafari(iphoneChrome)).toBe(false);
});

test("the offer follows the platform, the browser's install event and the person's choice", () => {
  const base = {
    platform: "android" as const,
    standalone: false,
    dismissed: false,
    canPrompt: true,
  };
  expect(installOffer(base)).toBe("prompt");
  // Android waits for the browser to say the app is installable.
  expect(installOffer({ ...base, canPrompt: false })).toBeNull();
  expect(installOffer({ ...base, platform: "ios", canPrompt: false })).toBe("ios");
  expect(installOffer({ ...base, platform: "other" })).toBeNull();
  expect(installOffer({ ...base, standalone: true })).toBeNull();
  expect(installOffer({ ...base, dismissed: true })).toBeNull();
});

test("closing it is remembered, and blocked storage never breaks the page", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
  };
  expect(readInstallDismissed(storage)).toBe(false);
  writeInstallDismissed(storage);
  expect(values.get(installDismissedKey)).toBe("dismissed");
  expect(readInstallDismissed(storage)).toBe(true);
  const blocked = {
    getItem: () => {
      throw new Error("blocked");
    },
    setItem: () => {
      throw new Error("blocked");
    },
  };
  expect(readInstallDismissed(blocked)).toBe(false);
  expect(() => writeInstallDismissed(blocked)).not.toThrow();
});
