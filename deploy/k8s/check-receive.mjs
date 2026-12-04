import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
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
  const run = (repo, version, backup = "0", planOutput = "") => {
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
      assert.ok(worker.env.some((item) => item.name === "SYNC_GITHUB_MEMBERSHIP_ENABLED"));
      assert.ok(worker.env.some((item) => item.name === "SYNC_GITHUB_ADMIN_TEAM"));
      assert.ok(
        worker.env.every((item) => item.name === "DATABASE_URL" || item.name.startsWith("SYNC_")),
      );
    }
  }
  // Expand-only migrations: writers keep serving through backup, migration and the roll.
  const online = run("hsulab-portal", "v0.1.9", "0", "PLAN online");
  assert.equal(online.status, 0, online.stderr);
  const onlineEvents = readFileSync(join(root, "events"), "utf8");
  assert.equal(onlineEvents.includes("--replicas=0"), false);
  assert.equal(onlineEvents.includes("maintenance"), false);
  assert.ok(onlineEvents.indexOf("backup\n") < onlineEvents.indexOf("patch deployment/portal"));
  const rejected = run("hsulab-portal", "v0.1.9", "1");
  assert.notEqual(rejected.status, 0);
  assert.equal(
    readFileSync(join(root, "events"), "utf8").includes("patch deployment/portal"),
    false,
  );
  assert.deepEqual(JSON.parse(readFileSync(join(root, "config/workloads.json"), "utf8")), base);
  const migrationFiles = Array.from(
    (await import("node:fs")).readdirSync(join(root, "state")),
  ).filter((name) => name.startsWith("migrate-") && name.endsWith(".json"));
  for (const name of migrationFiles) {
    const command = JSON.parse(readFileSync(join(root, "state", name), "utf8")).spec.template.spec
      .containers[0].command;
    assert.equal(command[1], "-e");
    assert.ok(command[2].includes("Database readiness deadline exceeded"));
    assert.ok(command[2].includes("Bun.spawn"));
  }
  // An online gateway agent that cannot read the release's access format: held before any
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
  assert.equal(
    readFileSync(join(root, "events"), "utf8").includes("patch deployment/portal"),
    false,
  );
  console.log(
    "K8s receiver verified: backup before migration/update, restricted inventory sidecar, compatible rollback and independent website deployment.",
  );
} finally {
  rmSync(root, { recursive: true, force: true });
}
