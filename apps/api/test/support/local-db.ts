/**
 * Integration checks run only against a throwaway local container: a loopback address, on whatever port
 * the CI entry point (`bun run ci`) started it. Never a shared or production host.
 */
export function isLocalTestHost(host: string): boolean {
  return /^(?:127\.0\.0\.1|localhost):\d+$/.test(host);
}
