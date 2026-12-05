/**
 * The diagrams and reference blocks a topic can place with `::name`. Plain names, so the checks
 * can run without React; `embeds.tsx` must give each one a component (the compiler enforces it).
 */
export const EMBED_NAMES = [
  "app-kinds",
  "app-connections",
  "connect-paths",
  "connect-enroll",
  "connect-signing",
  "connect-transports",
  "gateway-flow",
  "gateway-samples",
  "access-modes",
  "sso-flow",
  "token-kinds",
  "notify-flow",
] as const;
export type EmbedName = (typeof EMBED_NAMES)[number];
