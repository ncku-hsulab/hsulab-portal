import { categories } from "./content/categories";
import { createDocsIndex } from "./search";
import { createDocsSource } from "./source";

/**
 * The topics in this build: every `content/*.md`, read when the docs chunk loads. Adding a topic
 * is adding a file. `docs.test.ts` and the build run the same checks over the same files.
 */
const files = import.meta.glob<string>("./content/*.md", {
  query: "?raw",
  import: "default",
  eager: true,
});

export const docs = createDocsSource(files, categories);
export const docsIndex = createDocsIndex(docs);
