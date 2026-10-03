import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  readdirSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync, spawnSync } from "node:child_process";

// Exercise failure boundaries with a fake Docker command; never touch a real daemon.
for (const failure of ["none", "backup", "migration", "healthcheck"]) {
  const root = mkdtempSync(join(tmpdir(), "hsulab-deploy-check-"));
  try {
    for (const dir of ["secrets", "config", "state", "fake-bin", "persistent/hsulab-protal/s3"])
      mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(join(root, "persistent/hsulab-protal/s3/icon.webp"), "synthetic-icon");
    writeFileSync(
      join(root, "settings.env"),
      `HSULAB_ROOT=${root}\nTRAEFIK_APP_IP=172.29.46.2\nTUNNEL_MODE=udm\n`,
    );
    writeFileSync(join(root, "secrets/infra.env"), "# No real credentials\n");
    writeFileSync(join(root, "config/compose.yaml"), "services: {}\n");
    writeFileSync(join(root, "config/udm.yaml"), "services: {}\n");
    writeFileSync(join(root, "state/hsulab-protal.env"), "previous-success\n");
    const compose = join(root, "app.yaml");
    writeFileSync(compose, "services: {}\n");
    writeFileSync(join(root, "fake-bin/flock"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    writeFileSync(
      join(root, "fake-bin/docker"),
      `#!/bin/sh
printf '%s\\n' "$*" >> "$HSULAB_ROOT/commands"
case "$*" in
  *pg_dump*) [ "$CHECK_FAILURE" != backup ] || exit 1; echo 'mock dump';;
  *pg_restore*) cat >/dev/null; echo 'mock archive contents';;
  *'bun run db:deploy'*) [ "$CHECK_FAILURE" != migration ] || exit 1;;
  *'ps -q'*) echo 'synthetic-container';;
  *inspect*) echo '172.29.46.4';;
esac
exit 0
`,
      { mode: 0o700 },
    );
    writeFileSync(
      join(root, "fake-bin/curl"),
      '#!/bin/sh\nprintf "%s\\n" "$*" >> "$HSULAB_ROOT/commands"\n[ "$CHECK_FAILURE" != healthcheck ]\n',
      { mode: 0o700 },
    );
    writeFileSync(join(root, "fake-bin/sleep"), "#!/bin/sh\nexit 0\n", { mode: 0o700 });
    const digest = "a".repeat(64);
    const result = spawnSync(
      "bash",
      [
        "deploy/nas/deploy.sh",
        "hsulab-protal",
        "v0.1.0",
        `ghcr.io/ncku-hsulab/hsulab-protal@sha256:${digest}`,
        compose,
        `ghcr.io/ncku-hsulab/hsulab-protal-dashboard@sha256:${digest}`,
      ],
      {
        encoding: "utf8",
        env: {
          ...process.env,
          HSULAB_ROOT: root,
          CHECK_FAILURE: failure,
          PATH: `${root}/fake-bin:${process.env.PATH}`,
        },
      },
    );
    const commands = readFileSync(join(root, "commands"), "utf8");
    const state = readFileSync(join(root, "state/hsulab-protal.env"), "utf8");
    assert.ok(commands.includes(`-f ${root}/config/udm.yaml`));
    if (failure !== "backup") {
      assert.ok(
        commands.includes(
          `-f ${root}/releases/hsulab-protal/v0.1.0/migration.yaml run --rm -T --no-deps`,
        ),
      );
      assert.match(
        readFileSync(join(root, "releases/hsulab-protal/v0.1.0/migration.yaml"), "utf8"),
        /api:\n\s+healthcheck:\n\s+disable: true/,
      );
    }
    if (failure === "none") {
      assert.equal(result.status, 0, result.stderr);
      assert.ok(state.includes(digest));
      assert.equal(
        readFileSync(join(root, "state/hsulab-protal.previous.env"), "utf8"),
        "previous-success\n",
      );
      assert.ok(existsSync(join(root, "releases/hsulab-protal/v0.1.0/deployed-at")));
      assert.ok(commands.indexOf("pg_dump") < commands.indexOf("bun run db:deploy"));
      assert.ok(commands.indexOf("stop portal-rustfs") < commands.indexOf("start portal-rustfs"));
      assert.ok(
        commands.indexOf("run --rm portal-s3-init") < commands.indexOf("bun run db:deploy"),
      );
      const [backupName] = readdirSync(join(root, "backups/hsulab-protal"));
      assert.ok(backupName);
      assert.ok(readFileSync(join(root, "backups/hsulab-protal", backupName, "s3.tar")).length > 0);
      assert.ok(commands.indexOf("bun run db:deploy") < commands.indexOf("up -d"));
      assert.ok(commands.includes("ps -q api") && commands.includes("ps -q dashboard"));
      for (const endpoint of [
        ":3001/health",
        ":3002/.well-known/openid-configuration",
        ":80/healthz",
      ])
        assert.ok(commands.includes(endpoint));
      assert.ok(commands.indexOf(":80/healthz") < commands.indexOf("SELECT 1"));
    } else {
      assert.notEqual(result.status, 0);
      assert.equal(state, "previous-success\n");
      assert.ok(!existsSync(join(root, "releases/hsulab-protal/v0.1.0/deployed-at")));
      if (failure === "backup") {
        assert.ok(!commands.includes("bun run db:deploy"));
        assert.ok(commands.trim().endsWith("start"));
      } else {
        assert.ok(commands.trim().endsWith("stop"));
      }
    }
    assert.ok(!commands.includes("down") && !commands.includes("prune"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
// Compose renders configuration without contacting a daemon or starting containers.
const model = JSON.parse(
  execFileSync(
    "docker",
    [
      "compose",
      "--env-file",
      "deploy/nas/settings.env.example",
      "--env-file",
      "deploy/nas/infra.env.example",
      "-f",
      "deploy/nas/compose.yaml",
      "-f",
      "deploy/nas/udm.yaml",
      "config",
      "--format",
      "json",
    ],
    { encoding: "utf8" },
  ),
);
const proxy = model.services.traefik;
assert.ok(proxy.command.includes("--entrypoints.tunnel.forwardedheaders.trustedips=10.70.0.1/32"));
assert.equal(proxy.ports.length, 1);
assert.equal(proxy.ports[0].host_ip, "10.70.0.46");
assert.equal(String(proxy.ports[0].published), "18080");
assert.equal(proxy.ports[0].target, 8080);
for (const [name, service] of Object.entries(model.services))
  if (name !== "traefik") assert.ok(!service.ports?.length, `${name} must stay private`);
console.log(
  "Deploy checks passed: UDM origin, private storage, failure ordering and successful state.",
);
