import { chrome, fixtureTimeout, pkg, runFixture, source } from "./browser-fixture";
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

const dashboard = fileURLToPath(new URL("../", import.meta.url));

/* 新增自架服務: a code typed in 加入機器 on the first step is not dropped without asking. */
test.skipIf(!chrome)(
  "closing with a typed 加入機器 code asks first; without one it just closes",
  async () => {
    const [result] = await runFixture(
      `
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from ${JSON.stringify(Bun.resolveSync("@tanstack/react-query", dashboard))};
import { FlowDialog } from ${pkg("flow-dialog")};
import { TooltipProvider } from ${pkg("tooltip")};
import { NewRouteView } from ${source("features/app-routes/components/new-route-view.tsx")};
window.fetch = () => Promise.reject(new TypeError("offline"));
const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } });
client.setQueryData(["connect", "machines", "mine"], { items: [], relayHealthy: true });
const data = {
  configured: true, wanConfigured: true, wanAddress: null, allowAnyUpstream: true,
  suffix: "apps.hsulab.test", internalSuffix: null, infraSuffix: null, namespace: "alice",
  zonesAllowed: false, labDomains: [], labDomainsAllowed: false, roles: [], networks: [],
  routes: [], gateways: [],
  sync: { cursor: "c", configVersion: null, configAt: null, generation: 0, agents: [], notServed: [], warnings: [] },
};
const viewer = { id: "u", username: "alice", isAdmin: false };
let closed = 0;
const onClose = () => { closed++; };
createRoot(document.getElementById("root")).render(
  <QueryClientProvider client={client}><TooltipProvider>
    <FlowDialog open onClose={onClose} title="新增應用" description="新增" stepKey="route">
      <NewRouteView data={data} categories={[]} machineScope="mine" back={() => {}} onCreated={() => {}} reload={() => {}} via="machine" viewer={viewer} />
    </FlowDialog>
  </TooltipProvider></QueryClientProvider>,
);
const check = (condition, message) => { if (!condition) throw new Error(message); };
const wait = async (condition) => { const deadline = Date.now() + 8000; while (!condition()) { if (Date.now() > deadline) throw new Error("UI did not settle: " + condition.toString()); await new Promise((resolve) => setTimeout(resolve, 10)); } };
const button = (text) => [...document.querySelectorAll("button")].find((item) => item.textContent.trim() === text);
const asked = () => document.body.textContent.includes("放棄已填的內容？");
const type = (value) => {
  const input = document.getElementById("enroll-code");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
};
try {
  await wait(() => button("加入機器"));
  button("加入機器").click();
  const personal=()=>[...document.querySelectorAll("label")].find(label=>label.textContent.trim()==="個人模式");
  await wait(()=>personal());
  check(document.body.textContent.includes("--personal") && !document.getElementById("enroll-code"), "personal mode must be explicit and selected first");
  personal().click();
  await wait(() => document.getElementById("enroll-code"));
  button("關閉").click();
  await wait(() => closed === 1);
  check(!asked(), "nothing typed: it closes without asking");
  type("ABC");
  await wait(() => document.getElementById("enroll-code").value.replace(/\\W/g, "") === "ABC");
  personal().click();
  await wait(() => !document.getElementById("enroll-code"));
  personal().click();
  await wait(() => document.getElementById("enroll-code")?.value.replace(/\\W/g, "") === "ABC");
  await new Promise((resolve) => setTimeout(resolve, 50));
  button("關閉").click();
  await wait(asked);
  check(closed === 1, "a typed code: it asks before closing");
  document.body.dataset.result = "PASS";
} catch (error) { document.body.dataset.result = String(error); }
`,
      ["1180,820"],
    );
    expect(result).toBe("PASS");
  },
  fixtureTimeout(),
);
