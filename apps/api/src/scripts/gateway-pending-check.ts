import { desiredConfig, unappliedChanges } from "../features/app-routes/config-compiler.ts";
import { latestPublished } from "../features/app-routes/store.ts";
import { routeSuffixes } from "../features/app-routes/suffixes.ts";
import { readConfig } from "../lib/config.ts";
import { createDb } from "../lib/db.ts";

// Cutover check for gateway auto-apply (docs/GATEWAY-ACCESS-V2-PLAN.md §3, §13). Run it with
// the API's environment before deploying the release with migration 202611290004:
//   node apps/api/src/scripts/gateway-pending-check.ts
// From that release on, the first saved change applies every saved change, so this refuses
// (exit 1) while route changes are saved but not published. Publish or revert them first.
const config = readConfig();
const suffixes = routeSuffixes(config);
const db = createDb(config.DATABASE_URL);
try {
  if (!suffixes) {
    process.stdout.write(
      "App routes are not configured (no APP_ROUTE_SUFFIX); nothing to check.\n",
    );
  } else {
    const [published, desired] = await Promise.all([
      latestPublished(db),
      desiredConfig(db, suffixes, config.GATEWAY_ALLOW_ANY_UPSTREAM),
    ]);
    const pending = unappliedChanges(published?.config ?? null, desired);
    if (!pending.global && !pending.routes.length) {
      process.stdout.write(
        `No unpublished route changes (configuration v${published?.version ?? 0}). Safe to cut over.\n`,
      );
    } else {
      const words = { added: "new", removed: "deleted", changed: "changed" } as const;
      process.stdout.write(
        [
          "Unpublished route changes exist; publish or revert them before this release:",
          ...(pending.global
            ? ["  gateway-wide settings (suffix, networks or upstream policy)"]
            : []),
          ...pending.routes.map((route) => `  ${words[route.kind]} ${route.host}`),
          "",
        ].join("\n"),
      );
      process.exitCode = 1;
    }
  }
} finally {
  await db.$disconnect();
}
