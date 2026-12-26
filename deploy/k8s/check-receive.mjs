import assert from "node:assert/strict";
import {
  copyFileSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";

// Exercise the stopped-writer backup/migration/sidecar sequence without a cluster.
const root = mkdtempSync(join(tmpdir(), "hsulab-k8s-release-"));
try {
  for (const name of ["state", "config", "bin", "fake-bin"]) mkdirSync(join(root, name));
  const source = readFileSync("deploy/k8s/receive-release.sh", "utf8")
    .replace("root=/opt/hsulab", `root='${root}'`)
    .replaceAll("sed -i ", process.platform === "darwin" ? "sed -i '' " : "sed -i ");
  writeFileSync(join(root, "receiver.sh"), source);
  copyFileSync("deploy/k8s/migration-plan.mjs", join(root, "bin/migration-plan.mjs"));
  writeFileSync(
    join(root, "bin/run-backup-job.sh"),
    '#!/bin/sh\necho backup >> "$FIXTURE_ROOT/events"\nexit "${BACKUP_RESULT:-0}"\n',
    { mode: 0o700 },
  );
  writeFileSync(
    join(root, "bin/tunnel-route.sh"),
    '#!/bin/sh\necho "route $*" >> "$FIXTURE_ROOT/events"\n',
    { mode: 0o700 },
  );
  writeFileSync(
    join(root, "fake-bin/kubectl"),
    '#!/bin/sh\necho "kubectl $*" >> "$FIXTURE_ROOT/events"\ncase "$*" in *" get job "*) exit 1;; *" logs "*) echo "$PLAN_OUTPUT";; esac\n',
    { mode: 0o700 },
  );
  // cosign: records each verification; COSIGN_RESULT=1 stands for an unsigned or foreign image.
  writeFileSync(
    join(root, "bin/cosign"),
    '#!/bin/sh\necho "cosign $*" >> "$FIXTURE_ROOT/events"\nexit "${COSIGN_RESULT:-0}"\n',
    { mode: 0o700 },
  );
  for (const command of ["flock", "curl"])
    writeFileSync(join(root, `fake-bin/${command}`), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
  const base = {
    items: [
      {
        kind: "Deployment",
        metadata: { name: "portal" },
        spec: {
          template: {
            spec: {
              containers: [
                { name: "api", image: "old" },
                { name: "dashboard", image: "old" },
                { name: "traefik", image: "retained" },
              ],
            },
          },
        },
      },
      {
        kind: "Deployment",
        metadata: { name: "web" },
        spec: { template: { spec: { containers: [{ name: "app", image: "old" }] } } },
      },
      {
        kind: "Deployment",
        metadata: { name: "web-worker" },
        spec: { template: { spec: { containers: [{ name: "worker", image: "old" }] } } },
      },
    ],
  };
  const run = (repo, version, backup = "0", planOutput = "", cosign = "0") => {
    writeFileSync(join(root, "events"), "");
    writeFileSync(join(root, "config/workloads.json"), JSON.stringify(base));
    writeFileSync(
      join(root, "config/images.env"),
      "WEB_IMAGE=old\nPORTAL_IMAGE=old\nDASHBOARD_IMAGE=old\n",
    );
    const digest = `ghcr.io/ncku-hsulab/${repo}@sha256:${"a".repeat(64)}`;
    const dashboard =
      repo === "hsulab-portal"
        ? `ghcr.io/ncku-hsulab/hsulab-portal-dashboard@sha256:${"b".repeat(64)}`
        : "";
    return spawnSync("bash", [join(root, "receiver.sh"), repo], {
      encoding: "utf8",
      input: `${version}\n${digest}\n${dashboard}\nhenry753951\nfixture-only\n`,
      env: {
        ...process.env,
        FIXTURE_ROOT: root,
        BACKUP_RESULT: backup,
        PLAN_OUTPUT: planOutput,
        COSIGN_RESULT: cosign,
        COSIGN_RETRY_SECONDS: "0",
        PATH: `${root}/fake-bin:${process.env.PATH}`,
      },
    });
  };
  for (const version of ["v0.1.9", "v0.1.8"]) {
    const result = run("hsulab-portal", version);
    assert.equal(result.status, 0, result.stderr);
    const events = readFileSync(join(root, "events"), "utf8");
    assert.ok(events.indexOf("scale deployment portal --replicas=0") < events.indexOf("backup\n"));
    assert.ok(events.indexOf("backup\n") < events.indexOf("patch deployment/portal"));
    const manifest = JSON.parse(readFileSync(join(root, "config/workloads.json"), "utf8"));
    const containers = manifest.items[0].spec.template.spec.containers;
    assert.equal(containers.find((item) => item.name === "traefik").image, "retained");
    assert.equal(
      containers.some((item) => item.name === "inventory"),
      version === "v0.1.9",
    );
    assert.equal(manifest.items[1].spec.template.spec.containers[0].image, "old");
    if (version === "v0.1.9") {
      const worker = containers.find((item) => item.name === "inventory");
      assert.deepEqual(worker.command, ["node", "apps/api/src/features/inventory/worker.ts"]);
      assert.deepEqual(worker.readinessProbe.exec.command, ["node", "apps/api/src/features/inventory/healthcheck.ts"]);
      assert.ok(worker.env.some((item) => item.name === "SYNC_GITHUB_MEMBERSHIP_ENABLED"));
      assert.ok(worker.env.some((item) => item.name === "SYNC_GITHUB_ADMIN_TEAM"));
      assert.ok(
        worker.env.every((item) => item.name === "DATABASE_URL" || item.name.startsWith("SYNC_")),
      );
      // The GitHub App key and the Cloudflare token come from portal-inventory, which only this
      // container reads; portal-runtime (envFrom on the API) supplies only the database URL.
      for (const item of worker.env)
        assert.equal(
          item.valueFrom.secretKeyRef.name,
          item.name === "DATABASE_URL" ? "portal-runtime" : "portal-inventory",
          item.name,
        );
      assert.equal(worker.securityContext.readOnlyRootFilesystem, true);
      assert.equal(worker.securityContext.runAsNonRoot, true);
      assert.deepEqual(worker.volumeMounts, [{ name: "tmp-inventory", mountPath: "/tmp" }]);
      const patch = JSON.parse(readFileSync(join(root, "state/portal-release-patch.json"), "utf8"));
      assert.deepEqual(patch.spec.template.spec.volumes, [
        { name: "tmp-inventory", emptyDir: { sizeLimit: "64Mi" } },
      ]);
    }
    // Both images were verified against this repository's release workflow at this tag, before
    // any Job was created.
    const verifications = events.split("\n").filter((line) => line.startsWith("cosign verify"));
    assert.equal(verifications.length, 2);
    for (const line of verifications) {
      assert.ok(
        line.includes("--certificate-oidc-issuer https://token.actions.githubusercontent.com"),
      );
      assert.ok(
        line.includes(
          `--certificate-identity-regexp ^https://github\\.com/ncku-hsulab/hsulab-portal/\\.github/workflows/release\\.yml@refs/tags/${version.replaceAll(".", "\\.")}$`,
        ),
        line,
      );
      assert.ok(
        line.includes("--certificate-github-workflow-repository ncku-hsulab/hsulab-portal"),
      );
    }
    assert.ok(verifications[0].endsWith(`hsulab-portal@sha256:${"a".repeat(64)}`));
    assert.ok(verifications[1].endsWith(`hsulab-portal-dashboard@sha256:${"b".repeat(64)}`));
    assert.ok(events.indexOf("cosign verify") < events.indexOf(" create -f "));
  }
  // Expand-only migrations: writers keep serving through backup, migration and the roll.
  const online = run("hsulab-portal", "v0.1.9", "0", "PLAN online");
  assert.equal(online.status, 0, online.stderr);
  const onlineEvents = readFileSync(join(root, "events"), "utf8");
  assert.equal(onlineEvents.includes("--replicas=0"), false);
  assert.equal(onlineEvents.includes("maintenance"), false);
  assert.ok(onlineEvents.indexOf("backup\n") < onlineEvents.indexOf("patch deployment/portal"));
  // An image without the release workflow's signature: nothing runs, nothing changes.
  const unsigned = run("hsulab-portal", "v0.1.9", "0", "PLAN online\nGATEWAY ok", "1");
  assert.notEqual(unsigned.status, 0);
  assert.match(unsigned.stderr, /Signature check failed/);
  {
    const unsignedEvents = readFileSync(join(root, "events"), "utf8");
    // Three tries per image, then refused.
    assert.equal(unsignedEvents.split("cosign verify").length - 1, 6);
    for (const changed of [
      " create -f ",
      "backup\n",
      "maintenance",
      "--replicas=0",
      "patch deployment",
    ])
      assert.equal(unsignedEvents.includes(changed), false, changed);
    assert.deepEqual(JSON.parse(readFileSync(join(root, "config/workloads.json"), "utf8")), base);
    assert.equal(
      readdirSync(join(root, "state")).some((name) => name.startsWith(".cosign.")),
      false,
      "the registry login is removed",
    );
  }
  const rejected = run("hsulab-portal", "v0.1.9", "1");
  assert.notEqual(rejected.status, 0);
  assert.equal(
    readFileSync(join(root, "events"), "utf8").includes("patch deployment/portal"),
    false,
  );
  assert.deepEqual(JSON.parse(readFileSync(join(root, "config/workloads.json"), "utf8")), base);
  const migrationFiles = readdirSync(join(root, "state")).filter(
    (name) => name.startsWith("migrate-") && name.endsWith(".json"),
  );
  assert.ok(migrationFiles.length > 0);
  for (const name of migrationFiles) {
    const spec = JSON.parse(readFileSync(join(root, "state", name), "utf8")).spec.template.spec;
    const command = spec.containers[0].command;
    assert.equal(command[1], "-e");
    assert.ok(command[2].includes("Database readiness deadline exceeded"));
    assert.ok(command[2].includes("Bun.spawn"));
    // Migrations run as the schema owner; the serving role has DML only (db-roles.sql).
    assert.deepEqual(spec.containers[0].env, [
      {
        name: "DATABASE_URL",
        valueFrom: { secretKeyRef: { name: "portal-db-owner", key: "DATABASE_URL" } },
      },
    ]);
  }
  // Every release Job runs under Pod Security `restricted`.
  for (const name of readdirSync(join(root, "state")).filter((file) =>
    /^(warm|plan|migrate)-.*\.json$/.test(file),
  )) {
    const spec = JSON.parse(readFileSync(join(root, "state", name), "utf8")).spec.template.spec;
    assert.deepEqual(
      spec.securityContext,
      {
        runAsNonRoot: true,
        runAsUser: 1000,
        runAsGroup: 1000,
        seccompProfile: { type: "RuntimeDefault" },
      },
      name,
    );
    for (const container of spec.containers) {
      assert.equal(container.securityContext.allowPrivilegeEscalation, false, name);
      assert.deepEqual(container.securityContext.capabilities, { drop: ["ALL"] }, name);
    }
  }
  // An online gateway agent older than the release needs: held before any
  // change (no maintenance, backup, migration or image update), exit 75 for the poller.
  for (const output of [
    "PLAN online\nGATEWAY hold format 3: gw-1 (v0.1.85, reads 1,2)",
    "PLAN downtime x\nGATEWAY hold gateway reports unreadable",
  ]) {
    const heldRelease = run("hsulab-portal", "v0.1.9", "0", output);
    assert.equal(heldRelease.status, 75, heldRelease.stderr);
    assert.match(heldRelease.stderr, /update the gateway agent image/);
    const heldEvents = readFileSync(join(root, "events"), "utf8");
    for (const changed of [
      "backup\n",
      "maintenance",
      "--replicas=0",
      "patch deployment",
      "migrate-",
    ])
      assert.equal(heldEvents.includes(changed), false, changed);
    assert.deepEqual(JSON.parse(readFileSync(join(root, "config/workloads.json"), "utf8")), base);
  }
  const planSpec = JSON.parse(
    readFileSync(
      join(root, "state", `plan-portal-${"a".repeat(64)}`.slice(0, 50) + ".json"),
      "utf8",
    ),
  );
  assert.deepEqual(
    planSpec.spec.template.spec.containers[0].env.find((item) => item.name === "HSULAB_RELEASE"),
    { name: "HSULAB_RELEASE", value: "v0.1.9" },
  );
  const passed = run("hsulab-portal", "v0.1.9", "0", "PLAN online\nGATEWAY ok");
  assert.equal(passed.status, 0, passed.stderr);
  const web = run("hsulab-web", "v0.1.9");
  assert.equal(web.status, 0, web.stderr);
  {
    const webEvents = readFileSync(join(root, "events"), "utf8");
    const verifications = webEvents.split("\n").filter((line) => line.startsWith("cosign verify"));
    assert.equal(verifications.length, 1, "the website has one image");
    assert.match(verifications[0], /ncku-hsulab\/hsulab-web\/\\\.github\/workflows\/release/);
    assert.ok(verifications[0].endsWith(`hsulab-web@sha256:${"a".repeat(64)}`));
    const webMigration = JSON.parse(
      readFileSync(
        join(root, "state", `migrate-web-${"a".repeat(64)}`.slice(0, 50) + ".json"),
        "utf8",
      ),
    ).spec.template.spec.containers[0].env[0].valueFrom.secretKeyRef.name;
    assert.equal(webMigration, "web-db-owner");
  }
  assert.equal(
    readFileSync(join(root, "events"), "utf8").includes("patch deployment/portal"),
    false,
  );
  console.log(
    "K8s receiver verified: release signatures before any change, backup before migration/update, migrations as the schema owner, restricted inventory sidecar and Jobs, compatible rollback and independent website deployment.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
// The migration Job above runs as the schema owner: check the role split it relies on against the
// CI entry point's throwaway PostgreSQL (scripts/ci/run.ts sets CI_DATABASE_BASE for every step).
if (process.env.CI_DATABASE_BASE) {
  const { checkDbRoles } = await import("./check-db-roles.mjs");
  await checkDbRoles(process.env.CI_DATABASE_BASE);
  await checkDbRoles(process.env.CI_DATABASE_BASE, { connect: true });
} else {
  console.log("Database roles not checked here: CI_DATABASE_BASE is unset (bun run ci sets it).");
}
