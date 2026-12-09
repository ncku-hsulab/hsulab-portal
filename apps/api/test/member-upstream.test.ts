import assert from "node:assert/strict";
import test from "node:test";
import { labInfrastructureAddress } from "../src/features/app-routes/gateway-config.ts";

test("member routes may not point at lab infrastructure: management, NAS, pods and services", () => {
  for (const host of ["10.70.1.10", "10.70.1.200", "10.70.0.46", "10.42.3.4", "10.43.0.9"])
    assert.equal(labInfrastructureAddress(host), true, host);
  for (const host of ["10.70.0.47", "10.70.50.1", "203.0.113.7"])
    assert.equal(labInfrastructureAddress(host), false, host);
});
