import assert from "node:assert/strict";
import test from "node:test";
import { factorFor } from "../src/features/auth/sign-in.ts";
import { highRiskRefusal } from "../src/http/context.ts";

const now = new Date();
const fresh = { verifiedAt: now, via: "cookie" as const, automation: false };
const stale = {
  verifiedAt: new Date(now.getTime() - 600_000),
  via: "cookie" as const,
  automation: false,
};

test("each first factor records the factor that proves it; OAuth is strong only with two-factor on", () => {
  assert.equal(factorFor("PASSKEY"), "PASSKEY");
  assert.equal(factorFor("DEVICE"), "DEVICE");
  assert.equal(factorFor("AUTOMATION_KEY"), "AUTOMATION_KEY");
  assert.equal(factorFor("EMAIL"), "EMAIL");
  assert.equal(factorFor("GITHUB"), "OAUTH");
  assert.equal(factorFor("GITHUB", false), "OAUTH");
  assert.equal(factorFor("GITHUB", true), "OAUTH_2FA");
  assert.equal(factorFor("DISCORD", true), "OAUTH_2FA");
});

test("a high-risk action needs a cookie session verified recently by a strong factor", () => {
  assert.equal(highRiskRefusal({ ...fresh, factor: "PASSKEY" }, "general"), null);
  assert.equal(highRiskRefusal({ ...fresh, factor: "TOTP" }, "admin"), null);
  assert.equal(highRiskRefusal({ ...fresh, factor: "OAUTH_2FA" }, "admin"), null);
  assert.equal(
    highRiskRefusal({ ...stale, factor: "PASSKEY" }, "general"),
    "recent_login_required",
  );
  assert.equal(
    highRiskRefusal({ ...fresh, via: "bearer", factor: "PASSKEY" }, "general"),
    "cookie_session_required",
  );
  assert.equal(
    highRiskRefusal({ ...fresh, automation: true, factor: "AUTOMATION_KEY" }, "general"),
    "cookie_session_required",
  );
});

test("email alone satisfies an ordinary high-risk action only without a strong factor, never an admin-level one", () => {
  assert.equal(
    highRiskRefusal({ ...fresh, factor: "EMAIL", strongFactorAvailable: false }, "general"),
    null,
  );
  assert.equal(
    highRiskRefusal({ ...fresh, factor: "EMAIL", strongFactorAvailable: true }, "general"),
    "strong_factor_required",
  );
  assert.equal(
    highRiskRefusal({ ...fresh, factor: "EMAIL", strongFactorAvailable: false }, "admin"),
    "strong_factor_required",
  );
});

test("a GitHub or Discord sign-in without two-factor is the strongest factor only when the account has none", () => {
  assert.equal(
    highRiskRefusal({ ...fresh, factor: "OAUTH", strongFactorAvailable: false }, "general"),
    null,
  );
  assert.equal(
    highRiskRefusal({ ...fresh, factor: "OAUTH", strongFactorAvailable: true }, "general"),
    "strong_factor_required",
  );
  assert.equal(
    highRiskRefusal({ ...fresh, factor: "OAUTH", strongFactorAvailable: false }, "admin"),
    "strong_factor_required",
  );
});
