/**
 * Connect refuses a session-key document whose issuedAt is older than about two minutes at upload
 * (it stops a backdated document from entering the 10-minute high-risk window). The dashboard sets
 * issuedAt when the review is prepared, so a review that is older than this is prepared again before
 * a session-key signature. The limit sits well inside Connect's two minutes.
 */
export const SESSION_PREPARED_MAX_AGE_MS = 60_000;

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
