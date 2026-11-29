import type { Audience, GatewayConfig, GatewayRoute, Requirement } from "./gateway-config.ts";

/**
 * The policy plane of a signed configuration, compiled once per accepted version: which
 * requirement applies to a path and method of a route. Shared by Portal and the agent; the
 * agent's access check is the only place a path rule is matched, so Traefik and the agent can
 * never disagree about which rule applied.
 */

export type PathRequirement = {
  requirement: Requirement;
  audience: Audience;
  /** The matching rule, or null for the route's own requirement. */
  ruleId: string | null;
};
type CompiledRule = {
  prefix: string;
  below: string;
  methods: ReadonlySet<string> | null;
  result: PathRequirement;
};
export type RuleMatcher = {
  readonly rules: readonly CompiledRule[];
  readonly fallback: PathRequirement;
};

/**
 * Rules ordered for a first-match scan: the longest prefix first, then a rule that lists methods
 * before one for every method, then the configured order. A prefix matches itself and every
 * path below it (`/api` matches `/api` and `/api/x`, not `/apix`).
 */
export function compileRules(route: Pick<GatewayRoute, "access" | "rules">): RuleMatcher {
  const rules = route.rules
    .map((rule, position) => ({ rule, position }))
    .sort(
      (a, b) =>
        b.rule.prefix.length - a.rule.prefix.length ||
        Number(b.rule.methods.length > 0) - Number(a.rule.methods.length > 0) ||
        a.position - b.position,
    )
    .map(({ rule }) => ({
      prefix: rule.prefix,
      below: `${rule.prefix}/`,
      methods: rule.methods.length ? new Set<string>(rule.methods) : null,
      result: { requirement: rule.requirement, audience: rule.audience, ruleId: rule.id },
    }));
  return { rules, fallback: { requirement: route.access.mode, audience: "ANY", ruleId: null } };
}

/** What a request needs; `path` is decoded (see `matchPath`), `method` upper case. */
export function requirementFor(
  matcher: RuleMatcher,
  path: string,
  method: string,
): PathRequirement {
  for (const rule of matcher.rules)
    if (
      (path === rule.prefix || path.startsWith(rule.below)) &&
      (!rule.methods || rule.methods.has(method))
    )
      return rule.result;
  return matcher.fallback;
}

/** Encoded separators, dots or percent signs, backslashes, empty or dot segments. */
const AMBIGUOUS = /%2f|%5c|%2e|%25|\\|\/\/|(?:^|\/)\.{1,2}(?:\/|$)/i;

/**
 * The path of a forwarded request URI as the app will see it, or null when it is ambiguous (the
 * app might read it differently). Other escapes are decoded, so `/%61pi` cannot slip past a rule
 * for `/api`.
 */
export function matchPath(uri: string): string | null {
  const path = uri.split("?")[0] ?? "";
  if (!path.startsWith("/") || AMBIGUOUS.test(path)) return null;
  try {
    return decodeURIComponent(path);
  } catch {
    return null;
  }
}

export type RoutePolicy = { route: GatewayRoute; matcher: RuleMatcher };

/** A configuration indexed for the access check; quarantined routes are not served here. */
export class PolicyTable {
  readonly version: number;
  readonly routes: ReadonlyMap<string, RoutePolicy>;
  /** Route id → why this agent cannot serve it (see `quarantine` in the agent). */
  readonly quarantined: ReadonlyMap<string, string>;
  private readonly hosts: ReadonlyMap<string, RoutePolicy>;
  constructor(config: GatewayConfig, quarantined: ReadonlyMap<string, string> = new Map()) {
    this.version = config.version;
    this.quarantined = quarantined;
    this.routes = new Map(
      config.routes.map((route) => [route.id, { route, matcher: compileRules(route) }]),
    );
    this.hosts = new Map(
      [...this.routes.values()]
        .filter(({ route }) => route.enabled && !quarantined.has(route.id))
        .map((policy) => [policy.route.host, policy]),
    );
  }
  /** An enabled route this agent serves on `host` (the sign-in callback's lookup). */
  servedOn(host: string): RoutePolicy | undefined {
    return this.hosts.get(host);
  }
}

/** Whether a member's sign-in may satisfy this requirement on this route. */
export const membersAdmitted = (route: GatewayRoute, path: PathRequirement) =>
  route.access.members && path.audience !== "EXTERNALS";
