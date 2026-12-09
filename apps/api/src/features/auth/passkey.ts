import type { AuthenticatorTransport } from "@simplewebauthn/server";
import { z } from "@hono/zod-openapi";
import { sessionKeyField } from "./session-key.ts";

/** WebAuthn request and response shapes shared by Passkey sign-in and registration. */
export const optionsSchema = z
  .object({
    challengeId: z.uuid(),
    options: z.object({ challenge: z.string() }),
  })
  .openapi("PasskeyOptions");
export const passkeyResponseSchema = z.object({
  challengeId: z.uuid(),
  credential: z
    .object({
      id: z.string().min(1).max(4096),
      rawId: z.string().min(1).max(4096),
      type: z.literal("public-key"),
      response: z
        .object({
          clientDataJSON: z.string(),
          attestationObject: z.string().optional(),
          authenticatorData: z.string().optional(),
          signature: z.string().optional(),
          transports: z.array(z.string()).optional(),
        })
        .passthrough(),
      clientExtensionResults: z.record(z.string(), z.unknown()),
    })
    .passthrough(),
});

/**
 * A sign-in or re-verification assertion that may also authorize this browser's session key
 * (`hsulab.session-key/1`, see session-key.ts).
 */
export const passkeyAssertionSchema = passkeyResponseSchema
  .extend({ sessionKey: sessionKeyField.optional() })
  .openapi("PasskeyAssertion");

/**
 * The allow list of a WebAuthn request for one account (re-verification, approving a sign-in,
 * the NAS vault, a CLI device link). Every one of the account's Passkeys is listed, and each
 * also offers "hybrid" (a phone's Passkey by QR): with only "internal", Windows and Chrome skip
 * the picker and go straight to this computer's own Passkey, so a person could neither choose
 * another Passkey nor use another device (2026-12-09).
 */
export function passkeyAllowList(
  credentials: readonly { credentialId: string; transports: string[] }[],
) {
  return credentials.map((credential) => ({
    id: credential.credentialId,
    transports: [...new Set([...credential.transports, "hybrid"])] as AuthenticatorTransport[],
  }));
}
