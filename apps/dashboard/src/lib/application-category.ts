/** Where new entries are listed unless another category is chosen (matches the API default). */
export const DEFAULT_CATEGORY = "未分類";

/** Categories by name, with 未分類 always last; the same order as the API's shared list. */
export function sortCategories(categories: Iterable<string>): string[] {
  const unique = new Set([...categories].map((category) => category.trim()).filter(Boolean));
  const named = [...unique]
    .filter((category) => category !== DEFAULT_CATEGORY)
    .sort((a, b) => a.localeCompare(b, "zh-Hant"));
  return unique.has(DEFAULT_CATEGORY) ? [...named, DEFAULT_CATEGORY] : named;
}
