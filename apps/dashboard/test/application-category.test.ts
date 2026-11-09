import { expect, test } from "bun:test";
import { applicationCategory } from "../src/lib/application-category";

test("legacy English and Chinese lab services share a filter without changing custom categories", () => {
  const apps = [
    { name: "Website", category: "Lab services" },
    { name: "NAS", category: "實驗室服務" },
    { name: "Other", category: "Research tools" },
  ];
  const shown = apps.map((app) => ({ ...app, category: applicationCategory(app.category) }));
  expect([...new Set(shown.map((app) => app.category))]).toEqual(["實驗室服務", "Research tools"]);
  expect(shown.filter((app) => app.category === "實驗室服務").map((app) => app.name)).toEqual([
    "Website",
    "NAS",
  ]);
  expect(apps[0].category).toBe("Lab services");
  expect(applicationCategory(" LAB   SERVICES ")).toBe("實驗室服務");
});
