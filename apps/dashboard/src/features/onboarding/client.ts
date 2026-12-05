import { jsonBody, request } from "@/api/client";
import { parseAs, schemas } from "@/api/contract";
import type { components } from "@/api/schema.gen";
import { queryClient } from "@/lib/query-client";

export type Onboarding = components["schemas"]["Onboarding"];
export const onboardingKey = ["account", "onboarding"] as const;

export const parseOnboarding = parseAs(schemas.Onboarding);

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
