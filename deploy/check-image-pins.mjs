// Every production image is pinned by digest (issue #2): a moved or retagged upstream tag must not
// change what we build or run without a reviewed commit. Checked here, run by `bun run ci`:
//   - every `FROM` in a tracked Dockerfile (build bases and runtime bases),
//   - every `image` in the manifests deploy/k8s/render.mjs renders (Portal, website, Connect),
//   - every image literal in the other deploy/ scripts.
// Third-party images use `name:tag@sha256:<digest>` so a person can read the version; our own release
// images (ghcr.io/ncku-hsulab/...) are digest-only, as the release scripts require. To update one,
// resolve the new tag's index digest (`docker buildx imagetools inspect name:tag`) and commit both.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const OWN = /^ghcr\.io\/ncku-hsulab\/[a-z0-9-]+@sha256:[a-f0-9]{64}$/;
const PINNED = /^[a-z0-9][a-z0-9./_-]*:[A-Za-z0-9._-]+@sha256:[a-f0-9]{64}$/;

/** Null when the reference is pinned the way this repository pins images, else why not. */
export function imageProblem(ref) {
  if (OWN.test(ref) || PINNED.test(ref)) return null;
  if (/@sha256:[a-f0-9]{64}$/.test(ref)) return "add the tag before the digest (name:tag@sha256:…)";
  return "pin it by digest (name:tag@sha256:…)";
}

assert.equal(imageProblem("traefik:v3.7.13"), "pin it by digest (name:tag@sha256:…)");
assert.equal(
  imageProblem(`postgres@sha256:${"a".repeat(64)}`),
  "add the tag before the digest (name:tag@sha256:…)",
);
assert.equal(imageProblem(`docker.io/library/postgres:17.11@sha256:${"a".repeat(64)}`), null);
assert.equal(imageProblem(`ghcr.io/ncku-hsulab/hsulab-portal@sha256:${"a".repeat(64)}`), null);
assert.equal(
  imageProblem(`ghcr.io/ncku-hsulab/hsulab-portal:latest`),
  "pin it by digest (name:tag@sha256:…)",
);

const repo = fileURLToPath(new URL("..", import.meta.url));
const problems = [];
const report = (where, ref) => {
  const problem = imageProblem(ref);
  if (problem) problems.push(`${where}: ${ref} — ${problem}`);
};
const tracked = (...patterns) =>
  spawnSync("git", ["ls-files", "-z", "--", ...patterns], { cwd: repo, encoding: "utf8" })
    .stdout.split("\0")
    .filter(Boolean);

// 1. Dockerfiles: `FROM <image> [AS stage]`, where <image> is not an earlier stage.
const dockerfiles = tracked("Dockerfile", "*.Dockerfile", "**/Dockerfile", "**/*.Dockerfile");
assert.ok(dockerfiles.includes("Dockerfile"), "The app Dockerfile is checked");
for (const file of dockerfiles) {
  const stages = new Set();
  readFileSync(join(repo, file), "utf8")
    .split("\n")
    .forEach((line, index) => {
      const from = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(line);
      if (!from) return;
      if (!stages.has(from[1].toLowerCase())) report(`${file}:${index + 1}`, from[1]);
      if (from[2]) stages.add(from[2].toLowerCase());
    });
}

// 2. Image literals in the deploy scripts (tests and checks hold deliberate fakes).
for (const file of tracked("deploy/**/*.mjs", "deploy/**/*.sh")) {
  if (/(^|\/)check-|\.test\.mjs$/.test(file) || file === "deploy/check-image-pins.mjs") continue;
  readFileSync(join(repo, file), "utf8")
    .split("\n")
    .forEach((line, index) => {
      for (const match of line.matchAll(/\b[iI]mage\s*[:=]\s*["'`]([^"'`$\s]+)["'`]/g))
        report(`${file}:${index + 1}`, match[1]);
    });
}

// 3. What render.mjs produces, with our own images supplied as the release supplies them.
const out = mkdtempSync(join(tmpdir(), "hsulab-image-pins-"));
try {
  const own = (name) => `ghcr.io/ncku-hsulab/${name}@sha256:${"a".repeat(64)}`;
  const rendered = spawnSync(process.execPath, [join(repo, "deploy/k8s/render.mjs")], {
    cwd: out,
    encoding: "utf8",
    env: {
      ...process.env,
      WEB_IMAGE: own("hsulab-web"),
      PORTAL_IMAGE: own("hsulab-portal"),
      DASHBOARD_IMAGE: own("hsulab-portal-dashboard"),
      CONNECT_IMAGE: own("hsulab-connect"),
      CONNECT_ACME_EMAIL: "ops@example.org",
    },
  });
  assert.equal(rendered.status, 0, rendered.stderr);
  let count = 0;
  const walk = (node, where) => {
    if (Array.isArray(node)) node.forEach((item) => walk(item, where));
    else if (node && typeof node === "object")
      for (const [key, value] of Object.entries(node)) {
        if (key === "image" && typeof value === "string") {
          count += 1;
          report(where, value);
        } else walk(value, where);
      }
  };
  for (const name of ["workloads.json", "connect.json"]) {
    const { items } = JSON.parse(readFileSync(join(out, "deploy/k8s/generated", name), "utf8"));
    for (const item of items) walk(item, `render.mjs → ${name} ${item.kind}/${item.metadata.name}`);
  }
  assert.ok(count > 5, "The rendered manifests were walked");
} finally {
  rmSync(out, { recursive: true, force: true });
}

if (problems.length) {
  console.error(`Unpinned production images:\n  ${problems.join("\n  ")}`);
  process.exit(1);
}
console.log(
  `Image pins checked: ${dockerfiles.length} Dockerfiles, deploy scripts, rendered manifests.`,
);
