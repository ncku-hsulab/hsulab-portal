/**
 * 「帶我做一次」: the step-by-step tours a topic can start. The tour catalog
 * (features/tours/catalog.ts) is the one list; a topic naming any other id fails the checks.
 * Outside the docs, `?tour=<id>` on the tour's first page starts it too.
 */
import { isTourId, tourById, tourIds, type TourId } from "../tours/catalog";

export { isTourId, type TourId };
export const TOUR_IDS: readonly TourId[] = tourIds;

export const tourTitle = (id: TourId) => tourById(id)?.title ?? id;

/** The tour's first page, asking it to start. */
export function tourHref(id: TourId): string {
  const start = tourById(id)?.start ?? "/";
  return `${start}${start.includes("?") ? "&" : "?"}tour=${encodeURIComponent(id)}`;
}
