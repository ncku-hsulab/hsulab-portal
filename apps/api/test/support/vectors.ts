import { existsSync, readFileSync } from "node:fs";

// The shared vectors are read in place from the public hsulab-connect-protocol checkout (never
// copied here): HSULAB_CONNECT_VECTORS (the vectors directory itself), or a sibling
// `hsulab-connect-protocol` of a parent directory, as the dashboard's signing tests find them.
function vectorsDir(): URL {
  if (process.env.HSULAB_CONNECT_VECTORS)
    return new URL(`file://${process.env.HSULAB_CONNECT_VECTORS.replace(/\/$/, "")}/`);
  let dir = new URL("./", import.meta.url);
  for (let depth = 0; depth < 9; depth++) {
    const candidate = new URL("hsulab-connect-protocol/testdata/vectors/", dir);
    if (existsSync(new URL("jcs.json", candidate))) return candidate;
    dir = new URL("../", dir);
  }
  return new URL("hsulab-connect-protocol/testdata/vectors/", dir);
}
const VECTORS = vectorsDir();

export const vectors = <T>(name: string): T =>
  JSON.parse(readFileSync(new URL(name, VECTORS), "utf8")) as T;

/** The `skip` option of a test that reads vectors: false when they are there. */
export const vectorsMissing = existsSync(new URL("jcs.json", VECTORS))
  ? false
  : "hsulab-connect-protocol checkout not found next to the worktrees";
