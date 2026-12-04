import { expect, test } from "bun:test";
import {
  DEFAULT_CATEGORY,
  groupBySection,
  sectionTitle,
  sortCategories,
} from "../src/lib/application-category";

test("categories sort by name with 未分類 last; legacy names stay as stored", () => {
  expect(DEFAULT_CATEGORY).toBe("未分類");
  expect(sortCategories(["未分類", "服務", "基礎建設", "服務"])).toEqual([
    "服務",
    "基礎建設",
    "未分類",
  ]);
  expect(sortCategories(["Lab services", "未分類", "研究工具"])).toEqual([
    "研究工具",
    "Lab services",
    "未分類",
  ]);
  expect(sortCategories(["研究工具"])).toEqual(["研究工具"]);
});

test("every app list: public categories, then 成員的應用, then 未分類", () => {
  const items = [
    { name: "範例", category: "未分類", section: "uncategorized" as const },
    { name: "筆記", category: "未分類", section: "member" as const },
    { name: "Grafana", category: "基礎建設", section: "category" as const },
    { name: "kartsim", category: "研究工具", section: "category" as const },
    { name: "Wiki", category: "研究工具", section: "category" as const },
  ];
  const groups = groupBySection(items);
  expect(groups.map((group) => group.title)).toEqual([
    ...sortCategories(["基礎建設", "研究工具"]),
    "成員的應用",
    "未分類",
  ]);
  expect(
    groups.find((group) => group.title === "研究工具")?.items.map((item) => item.name),
  ).toEqual(["kartsim", "Wiki"]);
  expect(sectionTitle(items[1]!)).toBe("成員的應用");
  expect(groupBySection(items.slice(2)).map((group) => group.section)).toEqual([
    "category",
    "category",
  ]);
});
