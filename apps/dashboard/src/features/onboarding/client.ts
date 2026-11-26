import { jsonBody, request } from "@/api/client";
import { choice, flag, integer, record, text } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { queryClient } from "@/lib/query-client";

export type Onboarding = components["schemas"]["Onboarding"];
export const onboardingKey = ["account", "onboarding"] as const;

export function parseOnboarding(value: unknown): Onboarding {
  const data = record(value);
  const github = record(data.github);
  return {
    version: integer(data.version),
    show: flag(data.show),
    outcome:
      data.outcome === null ? null : choice(data.outcome, ["completed", "dismissed"] as const),
    github: { organization: text(github.organization), invites: flag(github.invites) },
    appRouteSuffix: data.appRouteSuffix === null ? null : text(data.appRouteSuffix),
    appRouteInternalSuffix:
      data.appRouteInternalSuffix === null ? null : text(data.appRouteInternalSuffix),
  };
}

export async function getOnboarding(signal?: AbortSignal): Promise<Onboarding> {
  return parseOnboarding(await request("/me/onboarding", { signal }));
}

/** Records that this revision was finished or closed; other cached data stays as it is. */
export async function saveOnboarding(
  version: number,
  outcome: "completed" | "dismissed",
): Promise<Onboarding> {
  const saved = parseOnboarding(
    await request("/me/onboarding", {
      ...jsonBody("PUT", { version, outcome }),
      invalidate: false,
    }),
  );
  queryClient.setQueryData(onboardingKey, saved);
  return saved;
}
