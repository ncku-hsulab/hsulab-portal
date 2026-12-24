import { expect, test } from "bun:test";
import { parseEnrollmentPreview } from "../src/features/connect/api/parse";

const answer = (requester?: object) => ({
  machineId: "m1",
  name: "gpu3",
  kind: "PERSONAL",
  joinTokenFixesKind: false,
  signers: [],
  signerChainFingerprint: "sha256:0",
  signerChainWords: "a b c d e f",
  approvalDraft: { payload: "e30", challenge: "x" },
  requester,
});

test("the enrolment preview says what the machine reported, as Connect sends it", () => {
  expect(
    parseEnrollmentPreview(answer({ hostname: "gpu3.lab", os: "linux", ip: "10.70.20.9" })),
  ).toMatchObject({ hostname: "gpu3.lab", os: "linux", requestIp: "10.70.20.9" });
  expect(
    parseEnrollmentPreview(answer({ hostname: null, os: null, ip: null })).hostname,
  ).toBeUndefined();
  expect(parseEnrollmentPreview(answer()).os).toBeUndefined();
});

test("the enrolment preview says when the code ends", () => {
  const end = "2026-12-24T03:10:00Z";
  expect(parseEnrollmentPreview({ ...answer(), expiresAt: end }).expiresAt).toBe(end);
});
