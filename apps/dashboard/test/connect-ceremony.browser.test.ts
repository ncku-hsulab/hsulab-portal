import { fixtureTimeout } from "./browser-fixture";
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

/*
 * Ceremony screens in a real browser (user decision, 2026-11-30): the shell's chrome is hidden
 * while a ceremony page is shown and comes back after it; Esc does what the exit does; while a
 * signed action is in progress neither Esc nor the exit dismisses it. (The pinned actions at
 * 375 px need the app's CSS; the screenshots check them.)
 */
const chrome = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  Bun.which("chromium"),
  Bun.which("google-chrome"),
].find((path): path is string => Boolean(path && existsSync(path)));

test.skipIf(!chrome)(
  "ceremonies hide the shell, honour Esc and the exit, and lock while signing",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "connect-ceremony-"));
    const dashboard = fileURLToPath(new URL("../", import.meta.url));
    let server: ReturnType<typeof Bun.serve> | undefined;
    let browser: ReturnType<typeof Bun.spawn> | undefined;
    try {
      const entry = join(directory, "fixture.tsx");
      await writeFile(
        entry,
        `
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { useFocusLayoutState } from ${JSON.stringify(Bun.resolveSync("@ncku-hsulab/ui/focus-layout", dashboard))};
import { CeremonyOverlay } from ${JSON.stringify(join(dashboard, "src/features/connect/lib/ceremony.tsx"))};
import { Ceremony } from ${JSON.stringify(join(dashboard, "src/features/connect/lib/ceremony-stage.tsx"))};
const log = { exits: 0, cancels: 0 };
const control = {};
function Host() {
  const [focus, withFocus] = useFocusLayoutState();
  const [page, setPage] = useState(true);
  const [busy, setBusy] = useState(false);
  const [overlay, setOverlay] = useState(false);
  Object.assign(control, { setPage, setBusy, setOverlay });
  return withFocus(
    <div style={{ display: "flex", flexDirection: "column", height: "100dvh" }}>
      <nav id="chrome" hidden={focus}>導覽</nav>
      <div id="scroll" style={{ flex: 1, overflowY: "auto" }}>
        {page ? (
          <Ceremony
            phase={busy ? "waiting" : "idle"}
            title="王小明 可以用 SSH 登入 gpu1"
            action={{ label: "用 Passkey 核准", onClick: () => {} }}
            quiet={[{ label: "稍後再說", onClick: () => log.exits++ }]}
            exit={() => log.exits++}
          >
            {Array.from({ length: 60 }, (_, index) => <p key={index}>第 {index} 行</p>)}
          </Ceremony>
        ) : (
          <p>清單</p>
        )}
      </div>
      <CeremonyOverlay open={overlay} busy={busy} onCancel={() => { log.cancels++; setOverlay(false); }}>
        <Ceremony phase={busy ? "waiting" : "idle"} title="簽署" action={{ label: "用 Passkey 簽署", onClick: () => {} }} quiet={[{ label: "取消", onClick: () => { log.cancels++; setOverlay(false); } }]} />
      </CeremonyOverlay>
    </div>,
  );
}
createRoot(document.getElementById("root")).render(<Host />);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const wait = async (condition) => { const deadline = Date.now() + 5000; while (!condition()) { if (Date.now() > deadline) throw new Error("UI did not settle: " + condition.toString()); await new Promise((resolve) => setTimeout(resolve, 10)); } };
const esc = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
const button = (text) => [...document.querySelectorAll("button")].find((item) => item.textContent === text);
try {
  await wait(() => button("稍後再說"));
  check(document.getElementById("chrome").hidden, "the shell chrome is hidden on a ceremony page");
  esc();
  check(log.exits === 1, "Esc does what the exit does");
  control.setBusy(true);
  await wait(() => document.querySelector("section[aria-busy]"));
  esc();
  check(log.exits === 1, "Esc does nothing while signing");
  control.setBusy(false);
  control.setOverlay(true);
  await wait(() => document.querySelector('[role="dialog"]'));
  check(document.querySelector('[role="dialog"]').getAttribute("aria-labelledby"), "the overlay is labelled by its heading");
  esc();
  check(log.exits === 1, "the page's Esc stays quiet under an overlay");
  await wait(() => !document.querySelector('[role="dialog"]'));
  check(log.cancels === 1, "Esc cancels the overlay " + log.cancels);
  control.setOverlay(true);
  await wait(() => document.querySelector('[role="dialog"]'));
  control.setBusy(true);
  await wait(() => !button("取消"));
  esc();
  await new Promise((resolve) => setTimeout(resolve, 50));
  check(document.querySelector('[role="dialog"]') && log.cancels === 1, "a signing overlay cannot be dismissed");
  control.setBusy(false);
  control.setOverlay(false);
  control.setPage(false);
  await wait(() => !document.getElementById("chrome").hidden);
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      );
      // Keep build resolver hooks outside the shared Bun test process.
      const bundler = join(directory, "bundle.ts");
      await writeFile(
        bundler,
        `import { dirname } from "node:path";
const dashboard = ${JSON.stringify(dashboard)};
const bundle = await Bun.build({
  entrypoints: [${JSON.stringify(entry)}],
  target: "browser",
  plugins: [{
    name: "dashboard-resolution",
    setup(build) {
      build.onResolve({ filter: /^\\.\\.?\\// }, ({ path, importer }) => ({ path: Bun.resolveSync(path, dirname(importer)) }));
      build.onResolve({ filter: /^@\\// }, ({ path }) => ({ path: Bun.resolveSync(\`./src/\${path.slice(2)}\`, dashboard) }));
      build.onResolve({ filter: /^(react|react-dom|motion|radix-ui|lucide-react|clsx|tailwind-merge|class-variance-authority)(\\/|$)/ }, ({ path }) => ({ path: Bun.resolveSync(path, dashboard) }));
    },
  }],
});
if (!bundle.success) { console.error(bundle.logs); process.exit(1); }
await Bun.write(${JSON.stringify(join(directory, "fixture.js"))}, await bundle.outputs[0].text());
`,
      );
      const built = Bun.spawn([process.execPath, bundler], {
        cwd: dashboard,
        stdout: "ignore",
        stderr: "pipe",
      });
      const buildErrors = await new Response(built.stderr).text();
      expect({ exitCode: await built.exited, errors: buildErrors }).toEqual({
        exitCode: 0,
        errors: "",
      });
      const javascript = await readFile(join(directory, "fixture.js"), "utf8");
      server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(request) {
          const path = new URL(request.url).pathname;
          if (path === "/fixture.js")
            return new Response(javascript, { headers: { "content-type": "text/javascript" } });
          if (path !== "/") return new Response(null, { status: 404 });
          return new Response(
            '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>body{margin:0}[hidden]{display:none}</style></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
            { headers: { "content-type": "text/html" } },
          );
        },
      });
      for (const size of ["1280,900", "375,812"]) {
        browser = Bun.spawn(
          [
            chrome!,
            "--headless",
            "--no-sandbox",
            "--no-first-run",
            "--disable-extensions",
            `--user-data-dir=${join(directory, "profile")}`,
            "--dump-dom",
            "--virtual-time-budget=10000",
            `--window-size=${size}`,
            server.url.href,
          ],
          { stdout: "pipe", stderr: "ignore" },
        );
        const html = await new Response(browser.stdout).text();
        expect(await browser.exited).toBe(0);
        expect(html.match(/data-result="([^"]*)"/)?.[1]).toBe("PASS");
      }
    } finally {
      browser?.kill();
      server?.stop(true);
      await rm(directory, { recursive: true, force: true });
    }
  },
  // A fresh runner's first Chrome launch can take 10 s or more (see fixtureTimeout).
  fixtureTimeout(),
);
