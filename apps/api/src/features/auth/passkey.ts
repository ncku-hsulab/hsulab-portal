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
