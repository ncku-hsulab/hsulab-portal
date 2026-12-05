/**
 * 「帶我做一次」: the step-by-step tours a topic can start. The ids (config.ts) are the tours that
 * exist today; a topic naming any other fails the checks. Starting one goes through `TourLauncher`, so
 * the docs never import the tour engine: the app hands one in.
 */
import { TOUR_IDS } from "./config";

export { TOUR_IDS };
export type TourId = (typeof TOUR_IDS)[number];

export const isTourId = (id: string): id is TourId => (TOUR_IDS as readonly string[]).includes(id);

export interface TourLauncher {
  /** Whether this person can take the tour here (role, device); false hides the button. */
  available(id: TourId): boolean;
  /** The tour's own name, for a topic that offers more than one. */
  label(id: TourId): string;
  start(id: TourId): void;
}

/** Until a launcher is provided: no buttons. */
export const noTours: TourLauncher = {
  available: () => false,
  label: (id) => id,
  start: () => undefined,
};
