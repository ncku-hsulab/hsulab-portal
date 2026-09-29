/**
 * An error whose message was written for people (in Chinese) and may be shown as is.
 * Anything else — browser DOMExceptions, TypeErrors, library errors — is English or
 * technical, so screens show their own fallback instead.
 */
export class UserFacingError extends Error {}

/** The message to show for a failure: ours if we wrote one, otherwise the fallback. */
export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof UserFacingError ? error.message : fallback;
}
