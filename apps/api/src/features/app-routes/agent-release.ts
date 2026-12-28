/**
 * Which gateway agent releases this Portal can serve, so a Portal release that needs a newer
 * agent waits until every online agent runs one (deploy/k8s/migration-plan.mjs keeps the same
 * rule; `apps/api/gateway-agent-minimum.json` is the release an image needs, read by both).
 */

/** The oldest agent release that reads what this Portal sends (explicit member lists in access state). */
export const MIN_AGENT_VERSION = "v0.1.149";

/**
 * Agents report their release from v0.1.85 on. One that does not, but holds a recent access
 * state without a stale-state error, reads format 2: it is v0.1.84. Anything else is unknown.
 */
const SILENT_READING_RELEASE = "v0.1.84";

export type AgentReleaseReport = {
  agentVersion: string | null;
  accessGeneration: bigint | number | null;
  lastError: string | null;
};

/** The release an agent runs, as reported or inferred; null when it cannot be told. */
export function agentRelease(report: AgentReleaseReport): string | null {
  if (report.agentVersion) return report.agentVersion;
  const reading =
    report.accessGeneration !== null && !/\baccess_state_/.test(report.lastError ?? "");
  return reading ? SILENT_READING_RELEASE : null;
}

const parse = (version: string) => {
  const match = /^v(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/.exec(version);
  return match ? match.slice(1).map(Number) : null;
};

/** Whether the agent runs `minimum` or newer; an unknown or unparseable release is not. */
export function agentCurrent(report: AgentReleaseReport, minimum = MIN_AGENT_VERSION): boolean {
  const release = agentRelease(report);
  const have = release ? parse(release) : null;
  const need = parse(minimum);
  if (!have || !need) return false;
  for (let index = 0; index < 3; index++)
    if (have[index] !== need[index]) return have[index]! > need[index]!;
  return true;
}
