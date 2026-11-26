import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { Me } from "@/api/contract";
import { canUseServices } from "@/app/routes";
import { getMailboxes } from "@/features/mailbox/client";
import { getMyNas } from "@/features/nas/client";
import { useMediaQuery } from "@/hooks/use-media-query";
import { useResource } from "@/hooks/use-resource";
import { queryClient } from "@/lib/query-client";
import { getOnboarding, onboardingKey, saveOnboarding, type Onboarding } from "./client";
import {
  afterRun,
  availableTopics,
  buildPlan,
  emptyMemory,
  parseMemory,
  resumeIndex,
  type TourMemory,
} from "./tour-plan";
import { closingTopic, tourTopics, type TopicId, type TourNeed } from "./tour-topics";

const minute = 60_000;
const memoryKey = "hsulab.portal.tour";

/** This device's tour memory; storage can be missing or blocked, which reads as empty. */
function readMemory(version: number): TourMemory {
  try {
    return parseMemory(JSON.parse(window.localStorage.getItem(memoryKey) ?? "null"), version);
  } catch {
    return emptyMemory(version);
  }
}
function writeMemory(memory: TourMemory) {
  try {
    window.localStorage.setItem(memoryKey, JSON.stringify(memory));
  } catch {
    // Resuming is a convenience; the tour still runs from the start.
  }
}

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

/** Whether a tour is on screen; panels it opens stay non-modal so its note keeps working. */
export function useTourRunning() {
  return useSyncExternalStore(
    (onChange) => {
      const observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributeFilter: ["data-tour-running"] });
      return () => observer.disconnect();
    },
    () => document.documentElement.hasAttribute("data-tour-running"),
    () => false,
  );
}

/**
 * Whether a panel opening now should be modal: not while a tour runs. Kept as it was when the
 * panel opened, so a tour ending meanwhile never swaps the open panel's focus handling.
 */
export function usePanelModal(open: boolean) {
  const touring = useTourRunning();
  const [state, setState] = useState({ open, modal: !touring });
  if (state.open !== open) setState({ open, modal: open ? !touring : state.modal });
  return state.open === open ? state.modal : open ? !touring : state.modal;
}

/** Radix panels: using the tour's note is not a click outside them. */
export function keepOpenForTour(event: { target: EventTarget | null; preventDefault: () => void }) {
  if (event.target instanceof Element && event.target.closest(".driver-popover"))
    event.preventDefault();
}

/**
 * The guided tour: offered once per revision on sign-in (never forced), reopened from the
 * account menu, the whole tour or one topic. Finishing or closing is saved on the server;
 * where a full tour stopped and which topics were seen stay on this device.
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
  const version = saved?.version ?? 0;
  const [offerClosed, setOfferClosed] = useState(false);
  const [centerOpen, setCenterOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const [memory, setMemory] = useState<TourMemory>(() => emptyMemory(0));
  const reduced = Boolean(useReducedMotion());
  const desktop = useMediaQuery("(min-width: 1024px)");
  const current = useRef<{ stop: () => void } | null>(null);
  useEffect(() => () => current.current?.stop(), []);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the revision is known only after the read
    if (version) setMemory(readMemory(version));
  }, [version]);

  const offer = autoOffer && Boolean(saved?.show) && !offerClosed && !running && !centerOpen;
  // The install suggestion waits for another visit once the tour has been offered.
  const [offeredThisVisit, setOfferedThisVisit] = useState(false);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- latch: once offered, stays offered
    if (offer) setOfferedThisVisit(true);
  }, [offer]);

  function record(outcome: "completed" | "dismissed") {
    if (!saved || (outcome === "dismissed" && saved.outcome !== null)) return;
    void saveOnboarding(saved.version, outcome).catch(() => undefined);
  }

  async function start(only?: TopicId[], from: "start" | "resume" = "start") {
    setCenterOpen(false);
    setOfferClosed(true);
    current.current?.stop();
    const allows = await readAccess(me);
    const whole = !only;
    const plan = buildPlan(whole ? [...tourTopics, closingTopic] : tourTopics, {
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
    const base = readMemory(version);
    current.current = runner.startTour(plan, {
      navigate,
      reducedMotion: reduced,
      phone: !desktop,
      start: whole && from === "resume" ? resumeIndex(plan, base.resume) : 0,
      onEnd: (outcome, reached) => {
        current.current = null;
        setRunning(false);
        const next = afterRun(readMemory(version), {
          plan,
          reached,
          completed: outcome === "completed",
          whole,
        });
        writeMemory(next);
        setMemory(next);
        record(whole && outcome === "completed" ? "completed" : "dismissed");
      },
    });
  }

  return {
    /** The small first-visit card: while the server says the tour is due. */
    offer,
    /** The tour was offered on this visit: other suggestions wait for the next one. */
    offeredThisVisit,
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
    resume: () => void start(undefined, "resume"),
    memory,
    running,
  };
}
