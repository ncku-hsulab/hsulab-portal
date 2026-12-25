import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  ReconfirmList,
  reconfirmWords,
} from "../src/features/connect/signing-devices/reconfirm-list";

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
