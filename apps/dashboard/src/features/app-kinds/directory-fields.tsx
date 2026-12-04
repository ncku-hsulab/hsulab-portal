import type { ReactNode } from "react";
import type { DirectoryApp } from "@/api/contract";

/** What 位置 needs of each app in 應用目錄 (what the person sees there). */
type Listed = Pick<DirectoryApp, "id" | "name" | "category" | "section" | "sortOrder">;
import { ChoiceRows } from "@/components/choice-rows";
import { Section, ToggleRow } from "@/components/list";
import { CategoryRows } from "@/features/applications/components/app-shared";
import { DEFAULT_CATEGORY, MEMBER_APPS, sortCategories } from "@/lib/application-category";

/** Where a new app goes in its section: first, last, or after another app. */
export type Position = "start" | "end" | { after: string };

/**
 * The apps a new one is placed among: those listed in the same section of 應用目錄. Without a
 * public category that is 成員的應用 (a member's app) or 未分類 (an administrator's).
 */
export function neighbours<T extends Listed>(
  apps: readonly T[],
  category: string,
  ownerIsAdmin: boolean,
): T[] {
  const named = category.trim() !== "" && category.trim() !== DEFAULT_CATEGORY;
  return apps
    .filter((app) =>
      named
        ? app.section === "category" && app.category.trim() === category.trim()
        : app.section === (ownerIsAdmin ? "uncategorized" : "member"),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "zh-Hant"));
}

/** The sort order that puts a new app at `position` among `apps` (sorted, as `neighbours`). */
export function sortOrderFor(apps: readonly Listed[], position: Position): number {
  if (apps.length === 0) return 0;
  if (position === "start") return Math.max(0, apps[0]!.sortOrder - 1);
  if (position === "end") return Math.min(9999, apps.at(-1)!.sortOrder + 1);
  const after = apps.find((app) => app.id === position.after);
  return Math.min(9999, (after ?? apps.at(-1)!).sortOrder + 1);
}

/**
 * 應用目錄 step of every create flow: whether it is listed, who sees it, its category and where
 * it goes. A member's app with no public category is listed under 成員的應用 with its owner.
 */
export function DirectoryFields({
  id,
  listed,
  onListed,
  roles,
  category,
  onCategory,
  categories,
  position,
  onPosition,
  apps,
  isAdmin,
}: {
  id: string;
  listed: boolean;
  onListed: (listed: boolean) => void;
  /** The 誰看得到 rows (each flow has its own role picker). */
  roles: ReactNode;
  category: string;
  onCategory: (category: string) => void;
  categories: readonly string[];
  position: Position;
  onPosition: (position: Position) => void;
  /** 應用目錄 as the person sees it, for 位置. */
  apps: readonly Listed[];
  /** Whether the person creating it is an administrator (its owner). */
  isAdmin: boolean;
}) {
  const choices = sortCategories([DEFAULT_CATEGORY, ...categories]);
  const near = neighbours(apps, category, isAdmin);
  const value = typeof position === "string" ? position : `after:${position.after}`;
  const section =
    category.trim() && category.trim() !== DEFAULT_CATEGORY
      ? category.trim()
      : isAdmin
        ? DEFAULT_CATEGORY
        : MEMBER_APPS;
  return (
    <>
      <Section label="應用目錄">
        <ToggleRow label="顯示在應用目錄" checked={listed} onChange={onListed} />
      </Section>
      {listed && (
        <>
          <Section caption="誰看得到" info="只決定應用目錄的可見範圍，不影響誰能開啟。">
            {roles}
          </Section>
          <CategoryRows
            id={`${id}-category`}
            value={category}
            categories={choices}
            onChange={onCategory}
            labelOf={(name) =>
              name === DEFAULT_CATEGORY && !isAdmin ? "不分類（列在成員的應用）" : name
            }
            info="應用目錄依序列出：公開類別、成員的應用、未分類。"
            footer={
              !isAdmin && section === MEMBER_APPS
                ? "列在「成員的應用」，並標示你是負責人。"
                : undefined
            }
          />
          {near.length > 0 && (
            <Section caption="位置" info={`在「${section}」裡的順序。`}>
              <ChoiceRows
                name={`${id}-position`}
                value={value}
                onChange={(next) =>
                  onPosition(
                    next === "start" || next === "end"
                      ? next
                      : { after: next.slice("after:".length) },
                  )
                }
                options={[
                  { value: "start", label: "最前面" },
                  ...near.map((app) => ({
                    value: `after:${app.id}`,
                    label: `放在 ${app.name} 之後`,
                  })),
                  { value: "end", label: "最後面" },
                ].filter(
                  // 「放在最後一個之後」 is 最後面.
                  (option) => option.value !== `after:${near.at(-1)!.id}`,
                )}
              />
            </Section>
          )}
        </>
      )}
    </>
  );
}
