import { importJWK, jwtVerify, SignJWT, type JWK } from "jose";

export const mailAudience = "hsulab-mailbox";
export const mailIssuer = "hsulab-protal";
export const bodyDigest = async (body: Uint8Array) =>
  Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(body).buffer)))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");

export async function signMailRequest(
  key: string,
  actor: { id: string; sessionId: string },
  method: string,
  path: string,
  body: Uint8Array,
) {
  return new SignJWT({ sid: actor.sessionId, method, path, bodyHash: await bodyDigest(body) })
    .setProtectedHeader({ alg: "ES256" })
    .setIssuer(mailIssuer)
    .setAudience(mailAudience)
    .setSubject(actor.id)
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(await importJWK(JSON.parse(key) as JWK, "ES256"));
}

export async function verifyMailRequest(
  key: string,
  token: string,
  method: string,
  path: string,
  body: Uint8Array,
) {
  const { payload } = await jwtVerify(token, await importJWK(JSON.parse(key) as JWK, "ES256"), {
    algorithms: ["ES256"],
    issuer: mailIssuer,
    audience: mailAudience,
    maxTokenAge: "60s",
    clockTolerance: 5,
    requiredClaims: ["sub", "sid", "iat", "exp"],
  });
  if (
    typeof payload.sub !== "string" ||
    typeof payload.sid !== "string" ||
    !/^[a-f0-9-]{36}$/.test(payload.sub) ||
    !/^[a-f0-9-]{36}$/.test(payload.sid) ||
    typeof payload.exp !== "number" ||
    typeof payload.iat !== "number" ||
    payload.exp - payload.iat > 60 ||
    payload.method !== method ||
    payload.path !== path ||
    payload.bodyHash !== (await bodyDigest(body))
  )
    throw new Error("invalid_mail_assertion");
  return { id: payload.sub, sessionId: payload.sid };
}
