import { z } from "zod";
import {
  createCredential,
  DEFAULT_OVERLAP_MINUTES,
  MAX_OVERLAP_MINUTES,
  rotateCredential,
} from "../features/connect-bridge/credentials.ts";
import { createDb } from "../lib/db.ts";

// Host-operator path for the HsuLab Connect bridge credential (docs/CONNECT-BRIDGE.md). It writes
// the new token to stdout only when stdout is a pipe, so it can go straight into the Secret
// connect-api reads, without being shown:
//   kubectl -n hsulab-production exec deploy/portal -c api -- \
//     node apps/api/src/scripts/connect-bridge-credential.ts --actor <admin username> [--rotate <overlap minutes>] |
//   kubectl -n hsulab-production create secret generic connect-portal-bridge \
//     --from-file=HSULAB_PORTAL_BRIDGE_TOKEN=/dev/stdin --dry-run=client -o yaml | kubectl apply -f -
// The audit log records the named administrator as the actor.
const flags = z
  .object({
    "--actor": z.string().min(1),
    "--rotate": z.coerce.number().int().min(0).max(MAX_OVERLAP_MINUTES).optional(),
  })
  .strict()
  .parse(
    Object.fromEntries(
      process.argv
        .slice(2)
        .flatMap((arg, index, all) => (index % 2 ? [] : [[arg, all[index + 1]]])),
    ),
  );
if (process.stdout.isTTY) {
  process.stderr.write("Refusing to print the token to a terminal; pipe it into the Secret.\n");
  process.exit(2);
}
const db = createDb(z.string().url().parse(process.env.DATABASE_URL));
try {
  const actor = await db.user.findFirst({
    where: {
      username: flags["--actor"],
      status: "ACTIVE",
      roles: { some: { role: { key: "admin" } } },
    },
    select: { id: true },
  });
  if (!actor) throw new Error("--actor must be an active administrator's username");
  const result =
    flags["--rotate"] === undefined
      ? await createCredential(db, actor.id)
      : await rotateCredential(db, actor.id, flags["--rotate"] ?? DEFAULT_OVERLAP_MINUTES);
  if (!result)
    throw new Error(
      flags["--rotate"] === undefined
        ? "A credential is already current; use --rotate <overlap minutes>"
        : "There is no current credential to rotate; omit --rotate",
    );
  process.stdout.write(result.token);
  process.stderr.write(`Bridge credential ${result.row.id} created.\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
} finally {
  await db.$disconnect();
}
