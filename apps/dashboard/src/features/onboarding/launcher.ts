import { useEffect, useRef, useState } from "react";
import { useResource } from "@/hooks/use-resource";
import { getOnboarding, onboardingKey } from "./client";
import { takeRememberedStep, type GuideScreen } from "./model";

// Read once per page load: the step a GitHub / Discord round trip started from.
let pendingResume = takeRememberedStep();

/**
 * When the guide is open and where: by itself while the server says it is due (or right after
 * a GitHub / Discord round trip started in it), and from the account menu.
 */
export function useGuideLauncher(autoOpen: boolean) {
  const [onboarding] = useResource(getOnboarding, onboardingKey);
  // undefined until the person opens or closes it; until then the server decides.
  const [chosen, setChosen] = useState<GuideScreen | null | undefined>(
    () => pendingResume ?? undefined,
  );
  const last = useRef<GuideScreen>("welcome");
  useEffect(() => {
    pendingResume = null;
  }, []);

  const due = autoOpen && onboarding.status === "ready" && onboarding.value.show;
  return {
    start: chosen !== undefined ? chosen : due ? ("welcome" as const) : null,
    /** Reopens where it was left during this visit; after the finish screen, from the top. */
    open: () => setChosen(last.current),
    close: (screen: GuideScreen) => {
      last.current = screen === "finish" ? "welcome" : screen;
      setChosen(null);
    },
  };
}
