import { SESSION_PREPARED_MAX_AGE_MS } from "./freshness";

/** True when a review prepared at `preparedAt` (epoch ms) is too old to sign with the session key. */
export function preparedIsStale(preparedAt: number, now: number): boolean {
  return now - preparedAt > SESSION_PREPARED_MAX_AGE_MS;
}

/** The lines a person reads on the review, in order: the sentence, the rows, the notes. */
export type ReviewLines = readonly string[];

/** Identical review lines: the re-prepared document says what the person already agreed to. */
export function sameReview(before: ReviewLines, after: ReviewLines): boolean {
  return before.length === after.length && before.every((line, index) => line === after[index]);
}
