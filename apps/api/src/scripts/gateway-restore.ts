import { z } from "zod";
import { bumpAfterRestore } from "../features/gateway/restore.ts";
import { createDb } from "../lib/db.ts";

// Host-operator command after a database restore (see docs/GATEWAY-ACCESS-PLAN.md):
//   node apps/api/src/scripts/gateway-restore.ts --access-above <generation> [--config-above <version>]
const flags = z
  .object({
    "--access-above": z.coerce.number().int().nonnegative().optional(),
    "--config-above": z.coerce.number().int().nonnegative().optional(),
  })
  .strict()
  .refine((value) => Object.keys(value).length > 0, "Give --access-above and/or --config-above")
  .parse(
    Object.fromEntries(
      process.argv
        .slice(2)
        .flatMap((arg, index, all) => (index % 2 ? [] : [[arg, all[index + 1]]])),
    ),
  );
const db = createDb(z.string().url().parse(process.env.DATABASE_URL));
try {
  const result = await bumpAfterRestore(db, {
    ...(flags["--access-above"] !== undefined && { accessAbove: flags["--access-above"] }),
    ...(flags["--config-above"] !== undefined && { configAbove: flags["--config-above"] }),
    signingKey: process.env.GATEWAY_CONFIG_SIGNING_KEY,
  });
  process.stdout.write(
    `Access generation ${result.generation}; configuration version ${result.configVersion ?? "unchanged"}.\n`,
  );
} finally {
  await db.$disconnect();
}
