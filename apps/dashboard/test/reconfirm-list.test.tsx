import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ReconfirmRow } from "../src/features/connect/machines/reconfirm";
import {
  ReconfirmList,
  reconfirmWords,
} from "../src/features/connect/signing-devices/reconfirm-list";

test("a removed Passkey that is not stopped comes before the machine", () => {
  const row = (stopFirst: boolean) =>
    renderToStaticMarkup(<ReconfirmRow signerRevoked stopFirst={stopFirst} onConfirm={() => {}} />);
  expect(row(true)).toContain('href="/security/passkeys"');
  expect(row(true)).toContain("請先停止已撤銷的 Passkey");
  expect(row(false)).not.toContain("href");
  expect(row(false)).toContain("確認後恢復連線");
});

const gpu1 = { machineId: "1", name: "gpu1" };
const nas = { machineId: "2", name: "lab-nas" };

test("the machines that stop are named, each with a link to confirm it again", () => {
  const html = renderToStaticMarkup(<ReconfirmList connections={[gpu1, nas]} />);
  expect(html).toContain("需要重新確認的機器");
  expect(html).toContain('href="/connect/m/gpu1"');
  expect(html).toContain('href="/connect/m/lab-nas"');
  expect(renderToStaticMarkup(<ReconfirmList connections={[]} />)).toBe("");
});

test("after the removal, the same machines are what is left to do", () => {
  expect(reconfirmWords([])).toBeUndefined();
  expect(reconfirmWords([gpu1])).toContain("gpu1");
  expect(reconfirmWords([gpu1, nas])).toContain("2 台");
});
