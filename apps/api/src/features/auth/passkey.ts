import { z } from "@hono/zod-openapi";

/** WebAuthn request and response shapes shared by Passkey sign-in and registration. */
export const optionsSchema = z.object({
  challengeId: z.uuid(),
  options: z.object({ challenge: z.string() }),
});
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
