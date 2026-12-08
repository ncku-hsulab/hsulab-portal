import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { docsCheck } from "./docs-check";
import { terminalHeaders } from "./terminal-headers";
import { webtermAssets } from "./webterm-assets";

/**
 * Local dev runs on localhost (Passkeys refuse IP origins, and cookies are per host), so a
 * page opened at 127.0.0.1 is redirected there. Only browser page loads; API calls pass.
 */
const localhostOnly: Plugin = {
  name: "localhost-only",
  configureServer(server) {
    server.middlewares.use((req, res, next) => {
      const [host, port] = (req.headers.host ?? "").split(":");
      if (
        host === "127.0.0.1" &&
        req.method === "GET" &&
        req.headers.accept?.includes("text/html")
      ) {
        res.writeHead(307, { Location: `http://localhost:${port}${req.url ?? "/"}` }).end();
        return;
      }
      next();
    });
  },
};

export default defineConfig({
  plugins: [localhostOnly, terminalHeaders(), webtermAssets(), docsCheck(), react(), tailwindcss()],
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    // Two documents: the dashboard, and the web terminal under its own CSP (PROTOCOL.md 12.8).
    // mailbox-preview.html stays out: it is a development fixture.
    rolldownOptions: {
      input: {
        index: fileURLToPath(new URL("./index.html", import.meta.url)),
        terminal: fileURLToPath(new URL("./terminal.html", import.meta.url)),
      },
    },
  },
  server: {
    // xfwd: the API records the browser's address for the sign-in list (TRUST_PROXY).
    proxy: { "/api": { target: "http://127.0.0.1:3001", xfwd: true } },
  },
});
