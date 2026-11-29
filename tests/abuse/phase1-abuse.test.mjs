import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { evaluateMinimumAge } from "../../supabase/functions/_shared/age-gate.ts";
import { generateNumericOtp, hmacSha256Hex, timingSafeEqualHex } from "../../supabase/functions/_shared/crypto.ts";
import { validateCollegeEmailDomain } from "../../supabase/functions/_shared/domain-policy.ts";
import { evaluateLivenessDecision } from "../../supabase/functions/_shared/liveness-policy.ts";
import { computeOtpBackoffSeconds, evaluateRateLimitState } from "../../supabase/functions/_shared/rate-limit.ts";

const disposableJson = JSON.parse(
  fs.readFileSync(path.join(process.cwd(), "config", "disposable-domains.json"), "utf8")
);
const DISPOSABLE = new Set(disposableJson.domains);

test("Abuse: rejects fake, non-college, spoofed subdomain, and disposable email domains", () => {
  const allowed = ["example-dev.edu.in"];

  assert.equal(validateCollegeEmailDomain("user@gmail.com", allowed, DISPOSABLE).reason, "domain_not_allowed");
  assert.equal(
    validateCollegeEmailDomain("user@evil-example-dev.edu.in", allowed, DISPOSABLE).reason,
    "domain_not_allowed"
  );
  assert.equal(
    validateCollegeEmailDomain("user@sub.example-dev.edu.in", allowed, DISPOSABLE).reason,
    "domain_not_allowed"
  );
  assert.equal(
    validateCollegeEmailDomain("user@mailinator.com", ["mailinator.com"], DISPOSABLE).reason,
    "disposable_domain"
  );
  assert.equal(
    validateCollegeEmailDomain("not-an-email", allowed, DISPOSABLE).reason,
    "invalid_email"
  );

  const valid = validateCollegeEmailDomain("  Student.One@EXAMPLE-DEV.EDU.IN ", allowed, DISPOSABLE);
  assert.equal(valid.ok, true);
  assert.equal(valid.normalizedEmail, "student.one@example-dev.edu.in");
});

test("Abuse: strict 18+ gate blocks minors on boundary dates and impossible dates", () => {
  const ref = new Date("2026-11-27T00:00:00Z");

  // 17 years, 364 days old -> blocked
  const oneDayTooYoung = evaluateMinimumAge("2008-11-28", 18, ref);
  assert.equal(oneDayTooYoung.validDate, true);
  assert.equal(oneDayTooYoung.is18Plus, false);

  // Turns 18 today -> allowed
  const exact18 = evaluateMinimumAge("2008-11-27", 18, ref);
  assert.equal(exact18.validDate, true);
  assert.equal(exact18.ageYears, 18);
  assert.equal(exact18.is18Plus, true);

  // Impossible & future dates rejected
  assert.equal(evaluateMinimumAge("2004-02-30", 18, ref).validDate, false);
  assert.equal(evaluateMinimumAge("2030-01-01", 18, ref).validDate, false);
});

test("Abuse: rate limiting blocks bursts and OTP backoff grows exponentially", () => {
  const t0 = new Date("2026-11-27T00:00:00Z");
  let state = null;

  for (let i = 1; i <= 3; i++) {
    const res = evaluateRateLimitState(state, 3, 600, 900, t0);
    assert.equal(res.decision.allowed, true);
    state = res.nextState;
  }

  const blocked = evaluateRateLimitState(state, 3, 600, 900, t0);
  assert.equal(blocked.decision.allowed, false);
  assert.equal(blocked.decision.retryAfterSeconds, 900);

  // Still blocked 5 minutes later
  const stillBlocked = evaluateRateLimitState(
    blocked.nextState,
    3,
    600,
    900,
    new Date("2026-11-27T00:05:00Z")
  );
  assert.equal(stillBlocked.decision.allowed, false);
  assert.equal(stillBlocked.decision.retryAfterSeconds, 600);

  assert.equal(computeOtpBackoffSeconds(1), 2);
  assert.equal(computeOtpBackoffSeconds(3), 8);
  assert.equal(computeOtpBackoffSeconds(5), 32);
});

test("Abuse: OTP generation & HMAC constant-time comparison", async () => {
  const otp = generateNumericOtp(6);
  assert.match(otp, /^\d{6}$/);

  const h1 = await hmacSha256Hex("secret", `otp:hash:${otp}`);
  const h2 = await hmacSha256Hex("secret", `otp:hash:${otp}`);
  const hWrong = await hmacSha256Hex("secret", "otp:hash:000000");

  assert.equal(timingSafeEqualHex(h1, h2), true);
  assert.equal(timingSafeEqualHex(h1, hWrong), false);
});

test("Abuse: liveness thresholds route borderline to manual review and estimated underage to immediate suspension", () => {
  const pass = evaluateLivenessDecision({
    livenessScore: 94.5,
    faceMatchScore: null,
    estimatedAgeMin: 20,
    estimatedAgeMax: 24,
  });
  assert.equal(pass.status, "passed");
  assert.equal(pass.isVerified, true);

  const borderline = evaluateLivenessDecision({
    livenessScore: 72,
    faceMatchScore: null,
    estimatedAgeMin: 18,
    estimatedAgeMax: 21,
  });
  assert.equal(borderline.status, "borderline_review");
  assert.equal(borderline.accountStatus, "manual_review_liveness");
  assert.equal(borderline.isVerified, false);

  const underageSignal = evaluateLivenessDecision({
    livenessScore: 96,
    faceMatchScore: 95,
    estimatedAgeMin: 14,
    estimatedAgeMax: 17,
  });
  assert.equal(underageSignal.status, "underage_suspected");
  assert.equal(underageSignal.accountStatus, "suspended");
  assert.equal(underageSignal.isVerified, false);
  assert.equal(underageSignal.shouldTriggerUnderageReview, true);
});
