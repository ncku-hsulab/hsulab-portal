import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Check the SSH trust boundary with fake commands; no network, containers or credentials.
const root = mkdtempSync(join(tmpdir(), "hsulab-receive-"));
try {
  for (const dir of ["config", "bin", "fake-bin"]) mkdirSync(join(root, dir));
  for (const project of ["hsulab-web", "hsulab-portal"])
    writeFileSync(join(root, `config/${project}.yaml`), "services: {}\n");
  writeFileSync(
    join(root, "bin/deploy.sh"),
    '#!/bin/sh\nprintf "%s\\n" "$@" > "$HSULAB_ROOT/deployed"\n',
    { mode: 0o700 },
  );
  writeFileSync(
    join(root, "fake-bin/docker"),
    '#!/bin/sh\ncat >/dev/null\nprintf "%s" "$DOCKER_CONFIG" > "$HSULAB_ROOT/docker-config"\n',
    { mode: 0o700 },
  );
  const digest = "a".repeat(64);
  const run = (project, fields) =>
    spawnSync("bash", ["deploy/nas/receive-release.sh", project], {
      encoding: "utf8",
      input: `${fields.join("\n")}\n`,
      env: { ...process.env, HSULAB_ROOT: root, PATH: `${root}/fake-bin:${process.env.PATH}` },
    });
  for (const project of ["hsulab-web", "hsulab-portal"]) {
    assert.equal(run(project, ["check"]).status, 0);
    const fields = [
      "v1.2.3",
      `ghcr.io/ncku-hsulab/${project}@sha256:${digest}`,
      project === "hsulab-portal"
        ? `ghcr.io/ncku-hsulab/hsulab-portal-dashboard@sha256:${digest}`
        : "",
      "henry753951",
      "synthetic_token",
    ];
    const result = run(project, fields);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(
      readFileSync(join(root, "deployed"), "utf8").includes(`${root}/config/${project}.yaml`),
    );
    assert.ok(!existsSync(readFileSync(join(root, "docker-config"), "utf8")));
    const jwt = run(
      project,
      fields.map((value, i) =>
        i === 4 ? `ghs_753951.${"a_-".repeat(600)}.synthetic-signature` : value,
      ),
    );
    assert.equal(jwt.status, 0, jwt.stderr);
    for (const [index, invalid] of [
      [0, "v1.2.3;id"],
      [1, "ghcr.io/other/app:latest"],
      [2, "untrusted-image"],
      [3, "actor;id"],
      [4, "token with spaces"],
    ]) {
      rmSync(join(root, "deployed"));
      assert.notEqual(
        run(
          project,
          fields.map((value, i) => (i === index ? invalid : value)),
        ).status,
        0,
      );
      assert.ok(!existsSync(join(root, "deployed")));
      // Restore only the synthetic marker for the next rejection check.
      writeFileSync(join(root, "deployed"), "synthetic");
    }
    assert.notEqual(run(project, [...fields, "extra input"]).status, 0);
  }
  assert.notEqual(run("other-project", ["check"]).status, 0);
  console.log(
    "SSH receiver checks passed: project/digest validation, fixed Compose and credential cleanup.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
