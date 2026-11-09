/** Display legacy English and Chinese labels as one category without rewriting stored data. */
export function applicationCategory(category: string): string {
  const label = category.trim();
  return /^lab\s+services$/i.test(label) ? "實驗室服務" : label;
}
