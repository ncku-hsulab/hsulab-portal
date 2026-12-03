import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { test } from "node:test";

test("release requires exact main push CI and never runs local builds", () => {
  const root = mkdtempSync(join(tmpdir(), "hsulab-release-"));
  const bin = join(root, "bin");
  const log = join(root, "calls.log");
  const commit = "a".repeat(40);
  try {
    mkdirSync(bin);
    writeFileSync(
      join(root, "release.sh"),
      readFileSync(new URL("../../../release.sh", import.meta.url)),
    );
    for (const [name, script] of [
      [
        "git",
        `printf 'git %s\\n' "$*" >> "$RELEASE_LOG"
case "$1" in
  status) printf '%s' "$RELEASE_DIRTY" ;;
  remote) echo 'git@github.com:ncku-hsulab/hsulab-portal.git' ;;
  rev-parse) [ "$2" != "--verify" ] || exit 1; echo "$RELEASE_COMMIT" ;;
esac`,
      ],
      [
        "gh",
        `printf 'gh %s\\n' "$*" >> "$RELEASE_LOG"
if [ "$1 $2" = "run list" ]; then
  [ "$RELEASE_API_FAIL" != "1" ] || exit 1
  # Like the script's --jq filter: a finished CI run only for the exact commit asked about.
  case " $* " in *" --commit $RELEASE_CI_COMMIT "*) [ -z "$RELEASE_CI_COMMIT" ] || echo "completed|success|https://ci.test/1" ;; esac
fi`,
      ],
      ["mise", `echo 'mise invoked' >> "$RELEASE_LOG"; exit 99`],
    ] as const)
      writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${script}\n`, { mode: 0o700 });
    for (const scenario of [
      { ciCommit: "", dirty: "", apiFail: "", dry: false, status: 1 },
      { ciCommit: "b".repeat(40), dirty: "", apiFail: "", dry: false, status: 1 },
      { ciCommit: commit, dirty: "", apiFail: "1", dry: false, status: 1 },
      { ciCommit: commit, dirty: " M file", apiFail: "", dry: false, status: 1 },
      { ciCommit: commit, dirty: "", apiFail: "", dry: true, status: 0 },
      { ciCommit: commit, dirty: "", apiFail: "", dry: false, status: 0 },
    ]) {
      writeFileSync(log, "");
      const result = spawnSync(
        "bash",
        [join(root, "release.sh"), "v9.8.7", ...(scenario.dry ? ["--dry-run"] : [])],
        {
          encoding: "utf8",
          timeout: 5000,
          env: {
            ...process.env,
            PATH: `${bin}:${process.env.PATH}`,
            RELEASE_LOG: log,
            RELEASE_COMMIT: commit,
            RELEASE_CI_COMMIT: scenario.ciCommit,
            RELEASE_DIRTY: scenario.dirty,
            RELEASE_API_FAIL: scenario.apiFail,
            // A missing or unfinished CI run is reported at once here, not after the real 30-minute wait.
            RELEASE_CI_TIMEOUT: "0",
            RELEASE_CI_INTERVAL: "0",
          },
        },
      );
      assert.equal(result.status, scenario.status, result.stderr);
      const calls = readFileSync(log, "utf8");
      assert.doesNotMatch(calls, /mise invoked|bun|npm/);
      if (scenario.status || scenario.dry) {
        assert.doesNotMatch(calls, /git tag |git push |gh release create/);
      } else {
        assert.ok(calls.includes(`git tag -a v9.8.7 ${commit} -m Release v9.8.7`));
        assert.ok(calls.includes("git push origin refs/tags/v9.8.7"));
        assert.ok(calls.includes("gh release create v9.8.7"));
      }
      if (!scenario.dirty)
        for (const filter of [
          "--repo ncku-hsulab/hsulab-portal",
          `--commit ${commit}`,
          "--json headSha,workflowName,status,conclusion,url",
        ])
          assert.ok(calls.includes(filter), `Missing CI filter: ${filter}`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
