/**
 * Which access-state formats a gateway agent reads, so a Portal release that needs a newer
 * format can wait until every agent does (deploy/k8s/migration-plan.mjs keeps the same rule;
 * `apps/api/gateway-access-format.json` is the number a release image needs, read by both).
 */

/** The access-state format this Portal signs and sends. */
export const ACCESS_STATE_FORMAT = 2;
/** The formats this agent reads (format 1 still comes from its disk or an older Portal). */
export const READABLE_ACCESS_FORMATS: readonly number[] = [1, 2];

/**
 * Every Portal since v0.1.84 sends only format 2. An agent that does not report its formats
 * (v0.1.84 itself) but holds a recent access state without a stale-state error is reading it.
 */
const SENT_BEFORE_REPORTING = 2;

export type AgentFormatReport = {
  accessFormats: readonly number[];
  accessGeneration: bigint | number | null;
  lastError: string | null;
};

export function agentFormats(report: AgentFormatReport): number[] {
  if (report.accessFormats.length) return [...report.accessFormats];
  const reading =
    report.accessGeneration !== null && !/\baccess_state_/.test(report.lastError ?? "");
  return reading ? [SENT_BEFORE_REPORTING] : [1];
}

/** Whether the agent reads `format`. */
export function agentReads(report: AgentFormatReport, format = ACCESS_STATE_FORMAT): boolean {
  return agentFormats(report).includes(format);
}
