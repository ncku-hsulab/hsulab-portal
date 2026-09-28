import { expect, test } from "bun:test";
import { safeReturnTo } from "../src/lib/return-to";

const issuer = "https://login.example.org";

test("accepts only issuer interaction URLs", () => {
  expect(safeReturnTo("/interaction/abc123", issuer)).toBe(
    "https://login.example.org/interaction/abc123",
  );
  expect(safeReturnTo("/interaction/abc123?next=https://evil.example.org", issuer)).toBeNull();
  expect(safeReturnTo("https://login.example.org/interaction/abc123", issuer)).toBe(
    "https://login.example.org/interaction/abc123",
  );
  expect(safeReturnTo("/oidc/interaction/abc123", issuer)).toBeNull();
  expect(safeReturnTo("https://evil.example.org/interaction/abc123", issuer)).toBeNull();
  expect(safeReturnTo("//evil.example.org/interaction/abc123", issuer)).toBeNull();
  expect(safeReturnTo("/interaction/../admin", issuer)).toBeNull();
  expect(safeReturnTo("/interaction/%2F%2Fevil", issuer)).toBeNull();
  expect(safeReturnTo("javascript:alert(1)", issuer)).toBeNull();
});

test("accepts only known SAML and gateway continuation routes", () => {
  const portal = "https://login.example.org";
  const saml = "https://saml.example.org";
  const gateway = `${portal}/api/v1/gateway/authorize?app=research&returnTo=https%3A%2F%2Fresearch.example.org%2F&state=${"x".repeat(43)}`;
  expect(safeReturnTo(gateway, issuer, saml, portal)).toBe(gateway);
  expect(
    safeReturnTo(
      `${portal}/api/v1/gateway/authorize?app=research&returnTo=https://evil.example.org`,
      issuer,
      saml,
      portal,
    ),
  ).toBeNull();
  const samlRequest = `${saml}/sso/test-sp?SAMLRequest=abc&SigAlg=rsa&Signature=xyz`;
  expect(safeReturnTo(samlRequest, issuer, saml, portal)).toBe(samlRequest);
  expect(
    safeReturnTo(`${samlRequest}&next=https://evil.example.org`, issuer, saml, portal),
  ).toBeNull();
});
