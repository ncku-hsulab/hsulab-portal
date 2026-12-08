import type { ReactNode } from "react";
import type { DirectoryApp } from "@/api/contract";

/** What 位置 needs of each app in 應用目錄 (what the person sees there). */
type Listed = Pick<DirectoryApp, "id" | "name" | "category" | "section" | "sortOrder">;
import { ChoiceRows } from "@ncku-hsulab/ui/choice-rows";
import { Section, ToggleRow } from "@ncku-hsulab/ui/list";
import { CategoryRows } from "@/features/applications/components/app-shared";
import { DEFAULT_CATEGORY, MEMBER_APPS, sortCategories } from "@/lib/application-category";

/** Where a new app goes in its section: first, last, or after another app. */
export type Position = "start" | "end" | { after: string };

/**
 * The apps a new one is placed among: those listed in the same section of 應用目錄. Without a
 * public category that is 成員的應用 when its creator owns it, or 未分類 when it is the lab's
 * (`lab`: an administrator's new app, owned by the 管理員 role).
 */
export function neighbours<T extends Listed>(
  apps: readonly T[],
  category: string,
  lab: boolean,
): T[] {
  const named = category.trim() !== "" && category.trim() !== DEFAULT_CATEGORY;
  return apps
    .filter((app) =>
      named
        ? app.section === "category" && app.category.trim() === category.trim()
        : app.section === (lab ? "uncategorized" : "member"),
    )
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, "zh-Hant"));
}

/**
 * What the server's position call takes for `position` among `apps` (sorted, as `neighbours`):
 * the app it follows, or null for first. 最後面 follows the last one.
 */
export function afterFor(apps: readonly Listed[], position: Position): string | null {
  if (position === "start" || apps.length === 0) return null;
  if (position === "end") return apps.at(-1)!.id;
  return apps.some((app) => app.id === position.after) ? position.after : apps.at(-1)!.id;
}

/**
 * 應用目錄 step of every create flow: whether it is listed, who sees it, its category and where
 * it goes. Without a public category a member's app is listed under 成員的應用 with its owner;
 * the lab's (an administrator's, owned by the 管理員 role) under 未分類.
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
  lab,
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
  /** The new app is the lab's (管理員 role), not its creator's. */
  lab: boolean;
}) {
  const choices = sortCategories([DEFAULT_CATEGORY, ...categories]);
  const near = neighbours(apps, category, lab);
  const value = typeof position === "string" ? position : `after:${position.after}`;
  const named = category.trim() !== "" && category.trim() !== DEFAULT_CATEGORY;
  const section = named ? category.trim() : lab ? DEFAULT_CATEGORY : MEMBER_APPS;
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
              name === DEFAULT_CATEGORY && !lab ? "不分類（列在成員的應用）" : name
            }
            info="應用目錄依序列出：公開類別、成員的應用、未分類。負責人是管理員角色的應用列在未分類。"
            footer={section === MEMBER_APPS ? "列在「成員的應用」，並標示你是負責人。" : undefined}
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
