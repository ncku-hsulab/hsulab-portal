/**
 * How old a document's `issuedAt` may be, as Connect enforces it (hsulab-connect, read-only).
 * Every dashboard constant that depends on these windows is defined here, once.
 */

/**
 * A passkey-signed document (for example `hsulab.chain-root/1`, the root of a new chain): Connect accepts
 * it within this window of `issuedAt` (internal/api/contract.go `recentVerification`, and the
 * chain-root check in internal/api/devicekeys.go `createChainRoot`).
 */
export const CONNECT_PASSKEY_ISSUED_WINDOW_MS = 5 * 60_000;

/**
 * A document signed with a browser session key: Connect's `sessionSignedMaxAge` (H5, see
 * internal/api/sessionkeys.go). The shorter window keeps a backdated `issuedAt` from stretching the
 * 10-minute high-risk window.
 */
export const CONNECT_SESSION_ISSUED_WINDOW_MS = 2 * 60_000;

/**
 * The dashboard's own margin inside CONNECT_SESSION_ISSUED_WINDOW_MS: a review prepared longer ago than
 * this is prepared again before a session-key signature, so the round trip never reaches Connect's limit.
 */
export const SESSION_PREPARED_MAX_AGE_MS = 60_000;
