// Every column the gateway access state reads must bump the generation when it changes, or
// agents keep serving the old state. The triggers live only in the migrations, so this reads
// what `accessContentIn` actually asks the database for and checks the triggers cover it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createDb } from "../src/lib/db.ts";
import { accessContentIn } from "../src/features/gateway/access-state.ts";

type Field = { name: string; type: string; list: boolean; id: boolean; relation?: Relation };
type Relation = { name: string | null; fields: string[] };

/** The models in schema.prisma: enough to follow relations to the columns that hold them. */
function readSchema(path: string): Map<string, Map<string, Field>> {
  const models = new Map<string, Map<string, Field>>();
  for (const [, name, body] of readFileSync(path, "utf8").matchAll(
    /^model (\w+) \{\n([^}]*)\}/gm,
  )) {
    const fields = new Map<string, Field>();
    for (const line of body!.split("\n")) {
      const match = /^\s+(\w+)\s+(\w+)(\[\])?\??(.*)$/.exec(line);
      if (!match) continue;
      const [, fieldName, type, list, rest] = match;
      const relation = /@relation\(([^)]*)\)/.exec(rest!)?.[1];
      fields.set(fieldName!, {
        name: fieldName!,
        type: type!,
        list: Boolean(list),
        id: /@id\b/.test(rest!),
        ...(relation !== undefined && {
          relation: {
            name: /^"([^"]+)"/.exec(relation.trim())?.[1] ?? null,
            fields:
              /fields:\s*\[([^\]]*)\]/
                .exec(relation)?.[1]
                ?.split(",")
                .map((item) => item.trim()) ?? [],
          },
        }),
      });
    }
    models.set(name!, fields);
  }
  return models;
}

const schema = readSchema(new URL("../../../prisma/schema.prisma", import.meta.url).pathname);

/** What the reader touches: columns per table, and tables whose new rows can enter the state. */
const reads = new Map<string, Set<string>>();
const rowSets = new Set<string>();
const read = (table: string, column: string) => {
  const field = schema.get(table)?.get(column);
  assert.ok(field, `${table}.${column} is in the schema`);
  if (!field.id) reads.set(table, (reads.get(table) ?? new Set()).add(column));
};

/** The relation's foreign key, on whichever side holds it; returns the related model. */
function follow(model: string, field: Field): string {
  const target = field.type;
  if (field.relation?.fields.length)
    for (const column of field.relation.fields) read(model, column);
  else {
    const owner = [...schema.get(target)!.values()].find(
      (other) =>
        other.type === model &&
        other.relation?.fields.length &&
        (other.relation.name ?? null) === (field.relation?.name ?? null),
    );
    assert.ok(owner, `${model}.${field.name} has an owning side in ${target}`);
    for (const column of owner.relation!.fields) read(target, column);
  }
  if (field.list) rowSets.add(target);
  return target;
}

const nested = new Set(["some", "every", "none", "is", "isNot"]);
function walkWhere(model: string, where: Record<string, unknown> | undefined): void {
  for (const [key, value] of Object.entries(where ?? {})) {
    if (key === "AND" || key === "OR" || key === "NOT") {
      for (const part of [value].flat()) walkWhere(model, part as Record<string, unknown>);
      continue;
    }
    const field = schema.get(model)!.get(key);
    assert.ok(field, `${model}.${key} is in the schema`);
    if (schema.has(field.type)) {
      const target = follow(model, field);
      const filter = value as Record<string, unknown>;
      const inner = Object.keys(filter).find((name) => nested.has(name));
      walkWhere(target, (inner ? filter[inner] : filter) as Record<string, unknown>);
    } else read(model, key);
  }
}

function walkArgs(model: string, args: Record<string, unknown> | true): void {
  if (args === true) return;
  walkWhere(model, args.where as Record<string, unknown> | undefined);
  for (const order of [args.orderBy ?? []].flat())
    for (const column of Object.keys(order as object)) read(model, column);
  for (const [key, value] of Object.entries((args.select ?? {}) as Record<string, unknown>)) {
    const field = schema.get(model)!.get(key);
    assert.ok(field, `${model}.${key} is in the schema`);
    if (schema.has(field.type))
      walkArgs(follow(model, field), value as Record<string, unknown> | true);
    else read(model, key);
  }
}

// A client that answers every read with nothing and remembers the question.
const modelOf = (delegate: string) => delegate[0]!.toUpperCase() + delegate.slice(1);
const recorder = new Proxy(
  {},
  {
    get: (_, delegate: string) => {
      const model = modelOf(delegate);
      assert.ok(schema.has(model), `${model} is a model`);
      const query =
        (many: boolean) =>
        async (args: Record<string, unknown> = {}) => {
          // A lookup by ids found elsewhere adds no rows of its own.
          const where = args.where as { id?: { in?: unknown } } | undefined;
          if (many && !where?.id?.in) rowSets.add(model);
          walkArgs(model, args);
          return many ? [] : null;
        };
      return { findMany: query(true), findFirst: query(false), findUnique: query(false) };
    },
  },
);
await accessContentIn(recorder as never, { fingerprint: "recorder" });
reads.delete("GatewayAuthState");
rowSets.delete("GatewayAuthState");
// The recorder must have seen the reader, or the checks below pass on nothing.
assert.ok(reads.get("GatewaySession")?.has("tokenHash"));
assert.ok(reads.get("User")?.has("email"));
assert.ok(reads.get("Role")?.has("key"));
assert.ok(rowSets.has("AccessTokenRoute"));

const databaseUrl = new URL(process.env.DATABASE_URL ?? "");
if (databaseUrl.host !== "127.0.0.1:55432")
  throw new Error("This integration check runs only against the local container");
databaseUrl.pathname = "/portal_gateway_triggers_test";
const db = createDb(databaseUrl.href);

try {
  const triggers = await db.$queryRaw<{ table: string; type: number; columns: string[] }[]>`
    SELECT c.relname AS "table", t.tgtype::int AS "type",
      ARRAY(SELECT a.attname::text FROM unnest(t.tgattr::int2[]) AS k(num)
        JOIN pg_attribute a ON a.attrelid = t.tgrelid AND a.attnum = k.num) AS "columns"
    FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    JOIN pg_proc p ON p.oid = t.tgfoid
    WHERE NOT t.tgisinternal AND p.proname = 'gateway_auth_bump'`;
  // pg_trigger.tgtype: INSERT 4, DELETE 8, UPDATE 16.
  const on = (table: string, bit: number) =>
    triggers.filter((row) => row.table === table && (row.type & bit) !== 0);
  const missing: string[] = [];
  for (const [table, columns] of reads) {
    if (on(table, 8).length === 0) missing.push(`DELETE on ${table}`);
    for (const column of columns)
      if (!on(table, 16).some((row) => row.columns.length === 0 || row.columns.includes(column)))
        missing.push(`UPDATE OF ${table}.${column}`);
  }
  for (const table of rowSets) if (on(table, 4).length === 0) missing.push(`INSERT on ${table}`);
  assert.deepEqual(missing, [], "add these to a gateway_auth_bump trigger");

  // And the triggers do what the catalog says.
  const generation = async () =>
    (await db.gatewayAuthState.findUniqueOrThrow({ where: { id: 1 } })).generation;
  const before = await generation();
  await db.$executeRaw`UPDATE "Role" SET "key" = "key" WHERE false`;
  assert.ok((await generation()) > before, "a statement on Role bumps the generation");

  console.log(
    `gateway triggers cover ${[...reads.values()].reduce((sum, set) => sum + set.size, 0)} columns on ${reads.size} tables`,
  );
} finally {
  await db.$disconnect();
}
