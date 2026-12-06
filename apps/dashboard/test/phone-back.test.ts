import { expect, test } from "bun:test";
import { contextHome, fallbackParent, navTree } from "../src/app/navigation";
import { HOME_PATHS, parentOf } from "@ncku-hsulab/ui/navigation/parent";

const crumb = (href: string) => ({ label: href, href });

test("a page's back link is the crumb before it, never a context's home", () => {
  for (const home of Object.values(contextHome)) expect(HOME_PATHS.has(home)).toBe(true);
  // 我的工作區 › 帳號安全: a product's own page, no back link.
  expect(parentOf([crumb("/"), crumb("/security")])).toBeUndefined();
  expect(parentOf([crumb("/admin"), crumb("/admin/users")])).toBeUndefined();
  // 說明 › a topic (a header that starts at the product): back to 說明.
  expect(parentOf([crumb("/docs"), crumb("/docs/cli")])?.href).toBe("/docs");
  // Deeper pages: their parent.
  expect(parentOf([crumb("/"), crumb("/security"), crumb("/security/passkeys")])?.href).toBe(
    "/security",
  );
  expect(parentOf([crumb("/")])).toBeUndefined();
  expect(parentOf(undefined)).toBeUndefined();
});

test("帳號安全 goes back to 個人; an item below its route goes back to the route", () => {
  const groups = navTree("workspace", { roles: ["admin"], connect: "up" });
  expect(fallbackParent(groups, "/security", "/security")).toEqual({
    label: "個人資料",
    href: "/account",
  });
  expect(fallbackParent(groups, "/connect", "/connect")).toBeUndefined();
  expect(fallbackParent(groups, "/admin/apps", "/admin/apps/a/1")).toEqual({
    label: "應用目錄",
    href: "/admin/apps",
  });
});
