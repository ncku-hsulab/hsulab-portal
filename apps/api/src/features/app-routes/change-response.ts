import type { Context } from "hono";
import type { ChangeResult } from "./route-changes.ts";
import { routeView } from "./store.ts";
import type { RouteSuffixes } from "./suffixes.ts";

/** A route change's answer: the route with its receipt, or why nothing was saved. */
export function answerChange(c: Context, result: ChangeResult, suffixes: RouteSuffixes | null) {
  if (result.ok)
    return c.json(
      { ...routeView(result.route, suffixes, result.wait), receipt: result.receipt },
      200,
    );
  switch (result.kind) {
    case "not_found":
      return c.json({ error: "not_found" }, 404);
    case "revision_not_found":
      return c.json({ error: "revision_not_found" }, 404);
    case "invalid":
      // A lab-domain host is an administrator's right, not a mistake in the input.
      return c.json(
        { error: result.problem },
        result.problem === "infra_owner_admin_only"
          ? 409
          : result.problem === "custom_host_admin_only" || result.problem === "zone_admin_only"
            ? 403
            : 400,
      );
    case "hostname_exists":
      return c.json({ error: "hostname_exists" }, 409);
    case "slug_exists":
      return c.json({ error: "slug_exists" }, 409);
    case "custom_host_dns": {
      const { ok: _ok, ...check } = result.check;
      return c.json({ error: "custom_host_dns" as const, ...check }, 422);
    }
    case "conflict":
      return c.json(
        {
          error: "route_revision_conflict" as const,
          conflictingFields: result.conflictingFields,
          by: result.by,
          at: result.at,
        },
        409,
      );
    case "config_invalid":
      return c.json(
        {
          error: "gateway_config_invalid" as const,
          problem: result.problem,
          routeId: result.routeId,
        },
        422,
      );
    default:
      return result satisfies never;
  }
}
