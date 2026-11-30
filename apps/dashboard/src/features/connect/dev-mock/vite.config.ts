import { mergeConfig } from "vite";
import base from "../../../../vite.config.ts";

/** DEV ONLY: the dashboard's own config, with /api sent to the mock Portal (dev-mock/server.ts). */
export default mergeConfig(base, {
  server: {
    proxy: {
      "/api": { target: `http://127.0.0.1:${process.env.MOCK_PORTAL_PORT ?? 3011}`, xfwd: true },
    },
  },
});
