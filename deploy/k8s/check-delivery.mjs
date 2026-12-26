import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

const root = mkdtempSync(join(tmpdir(), "hsulab-delivery-"));
try {
  for (const name of ["state", "bin", "fake-bin"]) mkdirSync(join(root, name));
  writeFileSync(
    join(root, "poll.sh"),
    readFileSync("deploy/k8s/poll-release.sh", "utf8").replace(
      "root=/opt/hsulab",
      `root='${root}'`,
    ),
  );
  writeFileSync(join(root, "fake-bin/flock"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  writeFileSync(
    join(root, "fake-bin/kubectl"),
    '#!/bin/sh\ncase "$*" in *"get configmap hsulab-web-release"*) cat "$FIXTURE_ROOT/request.json";; *"annotate "*) echo "$*" >> "$FIXTURE_ROOT/annotations";; esac\n',
    { mode: 0o700 },
  );
  writeFileSync(
    join(root, "bin/receive-release.sh"),
    '#!/bin/sh\ncat >/dev/null\necho "$1" >> "$FIXTURE_ROOT/calls"\nexit "${RECEIVER_RESULT:-0}"\n',
    { mode: 0o700 },
  );
  const data = {
    repo: "hsulab-web",
    version: "v0.1.9",
    image: `ghcr.io/ncku-hsulab/hsulab-web@sha256:${"a".repeat(64)}`,
    dashboard: "",
    actor: "henry753951",
    revision: "c".repeat(40),
  };
  data.releaseID = createHash("sha256").update(`${data.version}\n${data.image}\n\n`).digest("hex");
  const run = (value, result = "0") => {
    writeFileSync(join(root, "request.json"), JSON.stringify({ data: value }));
    return spawnSync("bash", [join(root, "poll.sh")], {
      encoding: "utf8",
      env: {
        ...process.env,
        FIXTURE_ROOT: root,
        RECEIVER_RESULT: result,
        PATH: `${root}/fake-bin:${process.env.PATH}`,
      },
    });
  };
  assert.equal(
    run({ ...data, image: data.image.replace("hsulab-web@", "hsulab-portal@") }).status,
    0,
  );
  assert.equal(run({ ...data, releaseID: "b".repeat(64) }).status, 0);
  assert.throws(() => readFileSync(join(root, "calls")));
  assert.equal(run(data, "1").status, 0);
  assert.equal(run(data).status, 0);
  assert.equal(
    readFileSync(join(root, "calls"), "utf8"),
    "hsulab-web\n",
    "Failed releases must not replay automatically",
  );
  writeFileSync(join(root, "state/hsulab-web.json"), JSON.stringify(data));
  assert.equal(run(data).status, 0);
  assert.equal(
    readFileSync(join(root, "calls"), "utf8"),
    "hsulab-web\n",
    "Completed release must be a no-op",
  );
  // A release held for an outdated gateway agent changed nothing: it is retried every poll.
  const held = { ...data, version: "v0.1.10" };
  held.releaseID = createHash("sha256").update(`${held.version}\n${held.image}\n\n`).digest("hex");
  assert.equal(run(held, "75").status, 0);
  assert.ok(readFileSync(join(root, "annotations"), "utf8").includes(`held=${held.releaseID}`));
  assert.equal(run(held, "75").status, 0);
  assert.equal(run(held).status, 0);
  assert.equal(
    readFileSync(join(root, "calls"), "utf8"),
    "hsulab-web\n".repeat(4),
    "A held release must be tried again on the next poll",
  );
  assert.ok(readFileSync(join(root, "annotations"), "utf8").includes(`deployed=${held.releaseID}`));
  assert.ok(
    readFileSync(join(root, "annotations"), "utf8")
      .trim()
      .split("\n")
      .every((line) => line.includes("--field-manager=flux-client-side-apply")),
    "Flux must preserve every receiver acknowledgement across reconciliations",
  );
  const flux = spawnSync(process.execPath, ["deploy/k8s/flux.mjs"], { encoding: "utf8" });
  assert.equal(flux.status, 0, flux.stderr);
  for (const item of JSON.parse(flux.stdout).items) {
    if (item.kind === "OCIRepository") {
      // Unsigned or foreign release metadata never reaches the cluster.
      const repo = item.metadata.name.replace(/-release$/, "");
      const [identity] = item.spec.verify.matchOIDCIdentity;
      assert.equal(item.spec.verify.provider, "cosign");
      assert.equal(item.spec.verify.matchOIDCIdentity.length, 1);
      const issuer = new RegExp(identity.issuer);
      const subject = new RegExp(identity.subject);
      assert.ok(issuer.test("https://token.actions.githubusercontent.com"));
      assert.ok(!issuer.test("https://token.actions.githubusercontent.com.evil.test"));
      const workflow = `https://github.com/ncku-hsulab/${repo}/.github/workflows/release.yml`;
      for (const ref of ["refs/tags/v0.1.116", "refs/heads/main"])
        assert.ok(subject.test(`${workflow}@${ref}`), ref);
      for (const other of [
        `${workflow}@refs/heads/feature`,
        `${workflow}@refs/tags/v0.1.116-rc1`,
        `https://github.com/ncku-hsulab/${repo}/.github/workflows/ci.yml@refs/heads/main`,
        `https://github.com/ncku-hsulab/hsulab-infra/.github/workflows/release.yml@refs/heads/main`,
        `https://github.com/someone/${repo}/.github/workflows/release.yml@refs/heads/main`,
      ])
        assert.ok(!subject.test(other), other);
    }
    if (item.kind === "Kustomization") {
      assert.equal(item.spec.prune, false);
      assert.equal(item.spec.deletionPolicy, "Orphan");
      assert.equal(item.spec.serviceAccountName, item.metadata.name);
    }
    if (item.kind === "Role") {
      assert.ok(
        item.rules.every((rule) => rule.resources.every((resource) => resource === "configmaps")),
      );
      assert.ok(
        item.rules
          .filter((rule) => rule.verbs.includes("patch"))
          .every((rule) => rule.resourceNames.length === 1),
      );
    }
  }
  const backup = spawnSync(process.execPath, ["deploy/k8s/backup.mjs"], {
    encoding: "utf8",
    env: {
      ...process.env,
      BACKUP_IMAGE: `ghcr.io/ncku-hsulab/hsulab-backup@sha256:${"a".repeat(64)}`,
    },
  });
  assert.equal(backup.status, 0, backup.stderr);
  for (const item of JSON.parse(backup.stdout).items) {
    if (item.kind !== "CronJob") continue;
    assert.equal(item.metadata.name, "hsulab-backup-daily");
    assert.equal(item.spec.concurrencyPolicy, "Forbid");
    const pod = item.spec.jobTemplate.spec.template.spec;
    assert.equal(pod.volumes.find((v) => v.name === "exports").emptyDir.sizeLimit, "4Gi");
    assert.equal(pod.affinity.podAntiAffinity.requiredDuringSchedulingIgnoredDuringExecution[0].labelSelector.matchLabels.app, "backup-export");
    assert.equal(item.spec.timeZone, "Etc/UTC");
    assert.equal(item.spec.jobTemplate.spec.backoffLimit, 0);
    assert.ok(item.spec.jobTemplate.spec.template.spec.volumes.every((volume) => !volume.hostPath));
  }
  mkdirSync(join(root, "exports"));
  mkdirSync(join(root, "backup-target"));
  writeFileSync(join(root, "backup-target/transfer-key"), "fixture-only");
  for (const [name, source] of Object.entries({
    pg_dump: "#!/bin/sh\necho fixture-dump\n",
    pg_isready: "#!/bin/sh\nexit 0\n",
    pg_restore: "#!/bin/sh\necho fixture-contents\n",
    stat: '#!/bin/sh\nwc -c < "$3"\n',
    date: '#!/bin/sh\necho "$BACKUP_STAMP"\n',
    ssh: '#!/bin/sh\ncat >/dev/null\nexit "${TRANSFER_RESULT:-1}"\n',
    openssl:
      '#!/bin/sh\nwhile [ "$#" -gt 0 ]; do if [ "$1" = -out ]; then shift; target=$1; fi; shift; done\ncat > "$target"\n',
  }))
    writeFileSync(join(root, `fake-bin/${name}`), source, { mode: 0o700 });
  writeFileSync(
    join(root, "backup.sh"),
    readFileSync("deploy/k8s/backup-job.sh", "utf8")
      .replaceAll("/exports", `${root}/exports`)
      .replaceAll("/backup-target", `${root}/backup-target`),
  );
  const transfer = (stamp, result) =>
    spawnSync("bash", [join(root, "backup.sh"), "hourly"], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${root}/fake-bin:${process.env.PATH}`,
        WEB_DB_PASSWORD: "fixture",
        PORTAL_DB_PASSWORD: "fixture",
        CONNECT_DB_PASSWORD: "fixture",
        BACKUP_USER: "fixture",
        BACKUP_HOST: "invalid.test",
        BACKUP_STAMP: stamp,
        TRANSFER_RESULT: result,
      },
    });
  assert.notEqual(transfer("20261008T040000Z", "1").status, 0);
  assert.ok(readFileSync(join(root, "exports/20261008T040000Z-hourly.cms")).length > 0);
  assert.throws(() => readFileSync(join(root, "exports/state/last-hourly-backup")));
  const accepted = transfer("20261008T040001Z", "0");
  assert.equal(accepted.status, 0, accepted.stderr);
  assert.equal(
    readFileSync(join(root, "exports/state/last-hourly-backup"), "utf8"),
    "20261008T040001Z\n",
  );
  assert.throws(() => readFileSync(join(root, "exports/20261008T040001Z-hourly.cms")));
  console.log(
    "Delivery checked: cross-project rejection, checksum validation, no failure replay, idempotence, signed and restricted Flux sources and native backup Jobs.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
