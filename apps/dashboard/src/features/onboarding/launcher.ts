import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import { canUseServices } from "@/app/routes";
import { getMailboxes } from "@/features/mailbox/client";
import { getMyNas } from "@/features/nas/client";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useResource } from "@/hooks/use-resource";
import { queryClient } from "@/lib/query-client";
import { getOnboarding, onboardingKey, saveOnboarding, type Onboarding } from "./client";
import { availableTopics, buildPlan } from "./tour-plan";
import { closingTopic, tourTopics, type TopicId, type TourNeed } from "./tour-topics";

const minute = 60_000;

/** Which optional areas this person can open, from the same reads their pages use. */
async function readAccess(me: Me) {
  const [mailbox, nas] = await Promise.all([
    queryClient
      .fetchQuery({
        queryKey: ["mailbox", "mailboxes"],
        queryFn: ({ signal }) => getMailboxes(signal),
        staleTime: minute,
      })
      .then((boxes) => boxes.length > 0)
      .catch(() => false),
    queryClient
      .fetchQuery({
        queryKey: ["nas", "me"],
        queryFn: ({ signal }) => getMyNas(signal),
        staleTime: minute,
      })
      .then((found) => found.configured && found.account !== null)
      .catch(() => false),
  ]);
  const needs: Record<TourNeed, boolean> = {
    services: canUseServices(me.roles),
    admin: me.roles.includes("admin"),
    mailbox,
    nas,
  };
  return (need: TourNeed) => needs[need];
}

/** Topics for the picker before the optional reads finish: the ones roles alone decide. */
export const topicsFor = (me: Me, extra: { mailbox?: boolean; nas?: boolean } = {}) =>
  availableTopics(tourTopics, (need: TourNeed) =>
    need === "services"
      ? canUseServices(me.roles)
      : need === "admin"
        ? me.roles.includes("admin")
        : Boolean(extra[need]),
  );

/**
 * The guided tour: offered once per revision on sign-in (never forced), reopened from the
 * account menu, the whole tour or one topic. Finishing or closing is saved on the server.
 */
export function useTour({
  me,
  navigate,
  autoOffer,
}: {
  me: Me;
  navigate: (path: string) => void;
  /** False while an app's sign-in waits to continue. */
  autoOffer: boolean;
}) {
  const [onboarding] = useResource(getOnboarding, onboardingKey);
  const saved: Onboarding | null = onboarding.status === "ready" ? onboarding.value : null;
  const [offerClosed, setOfferClosed] = useState(false);
  const [centerOpen, setCenterOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const reduced = Boolean(useReducedMotion());
  const desktop = useMediaQuery("(min-width: 1024px)");
  const current = useRef<{ stop: () => void } | null>(null);
  useEffect(() => () => current.current?.stop(), []);

  function record(outcome: "completed" | "dismissed") {
    if (!saved || (outcome === "dismissed" && saved.outcome !== null)) return;
    void saveOnboarding(saved.version, outcome).catch(() => undefined);
  }

  async function start(only?: TopicId[]) {
    setCenterOpen(false);
    setOfferClosed(true);
    current.current?.stop();
    const allows = await readAccess(me);
    const plan = buildPlan(only ? tourTopics : [...tourTopics, closingTopic], {
      allows,
      viewport: desktop ? "desktop" : "mobile",
      facts: {
        admin: me.roles.includes("admin"),
        suffixes: saved?.appRouteSuffix
          ? {
              wan: saved.appRouteSuffix,
              internal: saved.appRouteInternalSuffix ?? saved.appRouteSuffix,
            }
          : null,
        github: saved?.github ?? null,
      },
      only,
    });
    if (plan.length === 0) return;
    setRunning(true);
    // Driver.js loads only when someone starts a tour.
    const runner = await import("./tour-runner").catch(() => null);
    if (!runner) {
      setRunning(false);
      toast.error("導覽暫時無法載入，請重新整理後再試。");
      return;
    }
    current.current = runner.startTour(plan, {
      navigate,
      reducedMotion: reduced,
      onEnd: (outcome) => {
        current.current = null;
        setRunning(false);
        record(!only && outcome === "completed" ? "completed" : "dismissed");
      },
    });
  }

  return {
    /** The small first-visit card: while the server says the tour is due. */
    offer: autoOffer && Boolean(saved?.show) && !offerClosed && !running && !centerOpen,
    dismissOffer: () => {
      setOfferClosed(true);
      record("dismissed");
    },
    centerOpen,
    openCenter: () => {
      setOfferClosed(true);
      setCenterOpen(true);
    },
    closeCenter: () => {
      setCenterOpen(false);
      if (saved?.show) record("dismissed");
    },
    start: (only?: TopicId[]) => void start(only),
    running,
  };
}
