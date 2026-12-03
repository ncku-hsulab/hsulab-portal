import { compileRules, matchPath, requirementFor } from "./access-policy.ts";
import type { GatewayRoute } from "./gateway-config.ts";

/**
 * 存取預覽: what the gateway would decide for one person, path and method, with the reasons in
 * order. It uses the same rule matcher the agent uses, so the preview and the gateway cannot
 * disagree about which rule applies. Pure (the caller loads the person and, for an external
 * person, runs the admission check).
 */

export type PreviewSubject =
  | { kind: "anonymous" }
  | { kind: "member"; active: boolean; roles: readonly string[] }
  | { kind: "guest"; admitted: boolean; reason: string };

export type PreviewOutcome =
  | "allowed"
  | "allowed_anonymous"
  | "sign_in_required"
  | "token_required"
  | "denied";

export type Preview = {
  outcome: PreviewOutcome;
  /** The app receives who it is (signed identity headers). */
  identity: boolean;
  requirement: string;
  audience: string;
  rule: { id: string; prefix: string; methods: string[] } | null;
  /** Fixed codes, in the order they were decided. */
  reasons: string[];
};

export function previewAccess(
  route: Pick<GatewayRoute, "enabled" | "access" | "rules">,
  memberRoles: readonly string[] | null,
  subject: PreviewSubject,
  uri: string,
  method: string,
): Preview {
  const reasons: string[] = [];
  const path = matchPath(uri);
  const base = { identity: false, requirement: "–", audience: "–", rule: null };
  if (!route.enabled) return { ...base, outcome: "denied", reasons: ["route_disabled"] };
  if (path === null) return { ...base, outcome: "denied", reasons: ["ambiguous_path"] };
  const need = requirementFor(compileRules(route), path, method.toUpperCase());
  const rule = need.ruleId ? route.rules.find((item) => item.id === need.ruleId) : undefined;
  reasons.push(
    rule
      ? "rule_matched"
      : need.ruleId === null && route.rules.length
        ? "rules_combined_or_default"
        : "route_default",
  );
  reasons.push(`requirement_${need.requirement.toLowerCase()}`);
  const result = (outcome: PreviewOutcome, identity: boolean): Preview => ({
    outcome,
    identity,
    requirement: need.requirement,
    audience: need.audience,
    rule: rule ? { id: rule.id, prefix: rule.prefix, methods: [...rule.methods] } : null,
    reasons,
  });
  if (need.requirement === "DENY") return result("denied", false);

  // Whether this person's sign-in counts here.
  let admitted = false;
  if (subject.kind === "member") {
    if (!route.access.members) reasons.push("members_off");
    else if (need.audience === "EXTERNALS" || need.audience === "NONE")
      reasons.push("audience_externals_only");
    else if (!subject.active) reasons.push("account_inactive");
    else if (memberRoles !== null && !subject.roles.some((role) => memberRoles.includes(role)))
      reasons.push("role_missing");
    else {
      reasons.push(memberRoles === null ? "any_member" : "role_ok");
      admitted = true;
    }
  } else if (subject.kind === "guest") {
    if (!route.access.externals) reasons.push("externals_off");
    else if (need.audience === "MEMBERS" || need.audience === "NONE")
      reasons.push("audience_members_only");
    else if (!subject.admitted) reasons.push(subject.reason);
    else {
      reasons.push(subject.reason);
      admitted = true;
    }
  }

  if (need.requirement === "PUBLIC") {
    reasons.push(admitted ? "identity_passed" : "no_identity");
    return result(admitted ? "allowed" : "allowed_anonymous", admitted);
  }
  if (need.requirement === "TOKEN") return result("token_required", false);
  if (admitted) return result("allowed", true);
  return result(subject.kind === "anonymous" ? "sign_in_required" : "denied", false);
}
