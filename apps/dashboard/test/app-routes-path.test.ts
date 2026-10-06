import { expect, test } from "bun:test";
import {
  parentView,
  parseView,
  viewDepth,
  viewPath,
} from "../src/features/app-routes/lib/sub-path";

const id = "1d9e6d63-8a03-4d63-806b-97cb745a8b3c";

test("every page under /admin/routes round-trips through its URL", () => {
  for (const path of [
    "/admin/routes",
    "/admin/routes/new",
    "/admin/routes/networks",
    "/admin/routes/publish",
    `/admin/routes/r/${id}`,
    `/admin/routes/r/${id}/target`,
  ])
    expect(viewPath(parseView(path))).toBe(path);
});

test("unknown or malformed paths fall back to the overview", () => {
  expect(parseView("/admin/routes/r/not-an-id")).toEqual({ name: "overview" });
  expect(parseView(`/admin/routes/r/${id}/nope`)).toEqual({ name: "route", id });
  expect(parseView("/admin/routes/whatever")).toEqual({ name: "overview" });
});

test("each page knows its depth and parent", () => {
  const section = parseView(`/admin/routes/r/${id}/access`);
  expect(viewDepth(section)).toBe(2);
  expect(parentView(section)).toEqual({ name: "route", id });
  expect(parentView({ name: "route", id })).toEqual({ name: "overview" });
  expect(parentView({ name: "overview" })).toBeNull();
});
