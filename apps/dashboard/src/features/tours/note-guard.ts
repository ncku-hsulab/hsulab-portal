/** The tour's note sits outside any open panel: using it must not close that panel. */
export const fromTourNote = (target: EventTarget | null) =>
  target instanceof Element && target.closest("[data-tour-note]") !== null;
