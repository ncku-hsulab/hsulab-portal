import { mergeConfig, type Plugin } from "vite";
import base from "../../../../vite.config.ts";

/**
 * DEV ONLY: pretend to be another device, for checking the device setup in a desktop browser.
 * `?mockDevice=ios|ios-app|line|android|facebook` is kept for the tab (sessionStorage); `?mockDevice=`
 * clears it. ios: iPhone Safari tab (no Push API); ios-app: the home-screen app.
 */
const mockDevice: Plugin = {
  name: "mock-device",
  transformIndexHtml: () => [
    {
      tag: "script",
      injectTo: "head-prepend",
      children: `(() => {
  const agents = {
    ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    line: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Safari Line/14.19.0",
    facebook: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/120.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/450.0;]",
    android: "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36",
  };
  const query = new URLSearchParams(location.search).get("mockDevice");
  if (query !== null) sessionStorage.setItem("mockDevice", query);
  const kind = sessionStorage.getItem("mockDevice");
  if (!kind) return;
  const app = kind === "ios-app";
  const agent = agents[app ? "ios" : kind];
  if (agent) Object.defineProperty(Navigator.prototype, "userAgent", { get: () => agent });
  // Only Chromium offers its install sheet; never on an iPhone.
  if (kind !== "android")
    window.addEventListener("beforeinstallprompt", (event) => event.stopImmediatePropagation(), true);
  if (kind === "ios" || kind === "line") {
    delete window.PushManager;
    delete window.Notification;
  }
  if (app) {
    Object.defineProperty(Navigator.prototype, "standalone", { get: () => true });
    const media = window.matchMedia.bind(window);
    window.matchMedia = (text) =>
      text.includes("display-mode: standalone")
        ? Object.defineProperty(media("(min-width: 0px)"), "matches", { get: () => true })
        : media(text);
  }
})();`,
    },
  ],
};

/** DEV ONLY: the dashboard's own config, with /api sent to the mock Portal (dev-mock/server.ts). */
export default mergeConfig(base, {
  plugins: [mockDevice],
  server: {
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.MOCK_PORTAL_PORT ?? 3011}`, xfwd: true },
    },
  },
});
