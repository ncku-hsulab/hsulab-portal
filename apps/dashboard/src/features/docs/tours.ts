/**
 * 「帶我做一次」: the step-by-step tours a topic can start. The ids (config.ts) are the tours that
 * exist; a topic naming any other fails the checks. A tour starts from its first page with
 * `?tour=<id>` (the app's tour host reads and removes the parameter), so the docs never import
 * the tour engine.
 */
import { TOURS } from "./config";

export type TourId = keyof typeof TOURS;
export const TOUR_IDS = Object.keys(TOURS) as TourId[];

export const isTourId = (id: string): id is TourId => Object.hasOwn(TOURS, id);

export const tourTitle = (id: TourId) => TOURS[id].title;

/** The tour's first page, asking it to start. */
export function tourHref(id: TourId): string {
  const { start } = TOURS[id];
  return `${start}${start.includes("?") ? "&" : "?"}tour=${encodeURIComponent(id)}`;
}
