import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const chrome = [
  process.env.CHROME_BIN,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  Bun.which("chromium"),
  Bun.which("google-chrome"),
].find((path): path is string => Boolean(path && existsSync(path)));

test.skipIf(!chrome)(
  "publish sheet keeps diagnostics and diffs secondary on desktop/mobile and guards WAN apply",
  async () => {
    const directory = await mkdtemp(join(tmpdir(), "portal-publish-sheet-"));
    const dashboard = fileURLToPath(new URL("../", import.meta.url));
    let server: ReturnType<typeof Bun.serve> | undefined;
    let browser: ReturnType<typeof Bun.spawn> | undefined;
    let mutations = 0;
    try {
      const entry = join(directory, "fixture.tsx");
      await writeFile(
        entry,
        `
import { createRoot } from "react-dom/client";
import { useState } from "react";
import { PublishSheet } from ${JSON.stringify(join(dashboard, "src/features/app-routes/components/publish-view.tsx"))};
import { TooltipProvider } from ${JSON.stringify(join(dashboard, "src/components/ui/tooltip.tsx"))};
const blocked = location.search.includes("wan");
const idle = location.search.includes("idle");
const route = { id: "route-1", name: "研究工具", hostname: "research.apps.example.test", ingress: blocked ? "WAN" : "INTERNAL" };
const data = {
  configured: true, wanConfigured: false, wanAddress: null, routes: [route],
  allowAnyUpstream: true, upstreamPolicyChanged: false, othersPending: false, roles: [], networks: [], suffix: "apps.example.test", internalSuffix: null,
  published: { version: 8, publishedAt: new Date().toISOString() },
  changes: idle ? [] : [{kind: "changed", routeId: route.id, hostname: route.hostname, details:[{field:"upstream",from:"http://192.0.2.1:80",to:"http://192.0.2.2:8080"}]}],
  gateways: [
    {agentId:"pod-current-fixture",online:true,appliedVersion:8,lastSeenAt:new Date().toISOString(),certificateNotAfter:"2030-01-01T00:00:00Z",lastError:null},
    {agentId:"pod-old-fixture",online:true,appliedVersion:1,lastSeenAt:"2020-01-01T00:00:00Z",certificateNotAfter:null,lastError:"RAW_OLD_ERROR"}
  ]
};
function Fixture() {
  const [open, setOpen] = useState(true);
  return <TooltipProvider><button id="reopen" onClick={()=>setOpen(true)}>重新開啟</button><PublishSheet data={data} open={open} onOpenChange={setOpen} openRoute={()=>{throw new Error("unexpected navigation")}} reload={()=>{}} /></TooltipProvider>;
}
createRoot(document.getElementById("root")).render(<Fixture />);
const check = (condition, message) => {if(!condition)throw new Error(message)};
const wait = async (condition) => {const deadline=Date.now()+5000;while(!condition()){if(Date.now()>deadline)throw new Error("UI did not settle: "+condition.toString());await new Promise(resolve=>setTimeout(resolve,10));}};
const dialogs = () => [...document.querySelectorAll('[role="dialog"]')];
try {
  await wait(()=>dialogs().length===1);
  let main=dialogs()[0];
  check(main.textContent.includes(idle ? "設定已套用" : "服務已連線"),"old offline gateway must not override current availability");
  check(!/pod-current-fixture|pod-old-fixture|RAW_OLD_ERROR|192.0.2.2|2030|v8/.test(main.textContent),"technical details leaked into first layer");
  check(idle || (main.textContent.includes("研究工具")&&main.textContent.includes(route.hostname)),"pending row needs human name and hostname");
  check(main.classList.contains(matchMedia("(min-width:640px)").matches?"right-0":"bottom-0"),"responsive sheet side");
  const submit=main.querySelector('button[type="submit"]');
  if(idle){
    check(!submit,"no pending changes must not show a disabled primary action");
    check(main.querySelector('[data-slot="sheet-title"]').textContent==="路由狀態","idle title should describe status");
  }else if(blocked){
    check(submit.disabled,"WAN must block explicit apply");
    main.querySelector("form").requestSubmit();
    check(dialogs().length===1,"WAN apply must keep review open");
  }else{
    check(!submit.disabled,"internal pending change must allow explicit apply");
    main.querySelector('a[href="#gateway-details"]').click();
    await wait(()=>dialogs().length===1 && dialogs()[0].textContent.includes("pod-current-fixture"));
    let detail=dialogs().at(-1);
    check(detail.textContent.includes("服務詳情")&&detail.textContent.includes("pod-current-fixture"),"service sheet must expose technical ID");
    check(detail.textContent.includes("RAW_OLD_ERROR")&&detail.textContent.includes("v8"),"secondary diagnostics retained");
    const old = [...detail.querySelectorAll("li")].find(row=>row.textContent.includes("pod-old-fixture"));
    check(old.textContent.includes("離線"),"stale online flag must use shared freshness helper in details");
    check(document.querySelectorAll("form").length===1 && !document.querySelector("form form"),"single sheet must have one form");
    check(detail===main,"details must reuse the same panel");
    check(!detail.querySelector('button[type="submit"]'),"secondary view must not publish");
    [...detail.querySelectorAll("button")].find(button=>button.textContent==="返回").click();
    await wait(()=>!main.textContent.includes("pod-current-fixture"));
    [...main.querySelectorAll('button[type="button"]')].find(button=>button.textContent.includes("研究工具")).click();
    await wait(()=>dialogs().length===1 && dialogs()[0].textContent.includes("192.0.2.2:8080"));
    detail=dialogs().at(-1);
    check(detail.textContent.includes("192.0.2.2:8080"),"field diff must be available in secondary sheet");
    check(document.querySelectorAll("form").length===1 && !document.querySelector("form form"),"diff must reuse one form");
    [...detail.querySelectorAll("button")].find(button=>button.textContent==="返回").click();
    await wait(()=>!main.textContent.includes("192.0.2.2:8080"));
    main.querySelector('a[href="#gateway-details"]').click();
    await wait(()=>main.textContent.includes("pod-current-fixture"));
    [...main.querySelectorAll("button")].find(button=>button.textContent.includes("關閉")).click();
    await wait(()=>dialogs().length===0);
    check(main.querySelector('[data-slot="sheet-title"]').textContent==="服務詳情","closing must retain detail title instead of rendering fallback");
    document.getElementById("reopen").click();
    await wait(()=>dialogs().length===1);
    main=dialogs()[0];
    check(main.querySelector('[data-slot="sheet-title"]').textContent==="套用變更" && !main.textContent.includes("pod-current-fixture"),"reopening must reset to main view");
    check(document.querySelectorAll("form").length===1,"reopened panel must have one form");
    main.querySelector('button[type="submit"]').click();
    await wait(()=>dialogs().length===0);
  }
  document.body.dataset.result="PASS";
}catch(error){document.body.dataset.result=String(error)}
`,
      );
      // Keep build resolver hooks outside the shared Bun test process.
      const bundler = join(directory, "bundle.ts");
      await writeFile(
        bundler,
        `import { dirname } from "node:path";
const dashboard = ${JSON.stringify(dashboard)};
const entry = ${JSON.stringify(entry)};
const bundle = await Bun.build({
        entrypoints: [entry],
        target: "browser",
        plugins: [
          {
            name: "dashboard-resolution",
            setup(build) {
              build.onResolve({ filter: /^\\.\\.?\\// }, ({ path, importer }) => ({
                path: Bun.resolveSync(path, dirname(importer)),
              }));
              build.onResolve({ filter: /^@\\// }, ({ path }) => ({
                path: Bun.resolveSync(\`./src/\${path.slice(2)}\`, dashboard),
              }));
              build.onResolve({ filter: /^(react|react-dom)(\\/|$)/ }, ({ path }) => ({
                path: Bun.resolveSync(path, dashboard),
              }));
            },
          },
        ],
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
        async fetch(request) {
          const path = new URL(request.url).pathname;
          if (path === "/fixture.js")
            return new Response(javascript, { headers: { "content-type": "text/javascript" } });
          if (path === "/api/v1/admin/app-routes/publish") {
            mutations++;
            expect(request.method).toBe("POST");
            expect(await request.json()).toEqual({ expectedVersion: 8 });
            return Response.json({ version: 9 });
          }
          if (path !== "/") return new Response(null, { status: 404 });
          return new Response(
            '<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>',
            { headers: { "content-type": "text/html" } },
          );
        },
      });
      for (const size of ["1280,900", "390,844"]) {
        for (const mode of ["normal", "wan", "idle"]) {
          mutations = 0;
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
              `${server.url.href}?${mode}`,
            ],
            { stdout: "pipe", stderr: "ignore" },
          );
          const html = await new Response(browser.stdout).text();
          expect(await browser.exited).toBe(0);
          expect(html.match(/data-result="([^"]*)"/)?.[1]).toBe("PASS");
          expect(mutations).toBe(mode === "normal" ? 1 : 0);
        }
      }
    } finally {
      browser?.kill();
      server?.stop(true);
      await rm(directory, { recursive: true, force: true });
    }
  },
  30000,
);
