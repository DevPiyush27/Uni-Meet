import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import test from "node:test";

function getLocalSupabaseEnv() {
  if (process.env.SUPABASE_URL && process.env.SUPABASE_ANON_KEY) {
    return {
      apiUrl: process.env.SUPABASE_URL,
      anonKey: process.env.SUPABASE_ANON_KEY,
      mailpitUrl: process.env.MAILPIT_URL ?? "http://127.0.0.1:54324",
    };
  }

  const raw = execFileSync("npx", ["--yes", "supabase@latest", "status", "-o", "json"], {
    encoding: "utf8",
    shell: process.platform === "win32",
  });
  const parsed = JSON.parse(raw);
  return {
    apiUrl: parsed.API_URL,
    anonKey: parsed.ANON_KEY,
    serviceRoleKey: parsed.SERVICE_ROLE_KEY,
    mailpitUrl: parsed.MAILPIT_URL ?? "http://127.0.0.1:54324",
  };
}

async function clearLocalRateLimits(apiUrl, serviceRoleKey) {
  if (!apiUrl.includes("127.0.0.1") && !apiUrl.includes("localhost")) return;
  await fetch(`${apiUrl}/rest/v1/rate_limits?bucket_key=neq.__never__`, {
    method: "DELETE",
    headers: { apikey: serviceRoleKey, Authorization: `Bearer ${serviceRoleKey}` },
  });
}

async function postFn(apiUrl, fnName, body, token) {
  const res = await fetch(`${apiUrl}/functions/v1/${fnName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: token,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function fetchLatestOtpFromMailpit(mailpitUrl, recipientEmail) {
  for (let i = 0; i < 10; i++) {
    const listRes = await fetch(`${mailpitUrl}/api/v1/messages`);
    const listJson = await listRes.json();
    const match = (listJson.messages ?? []).find((msg) =>
      (msg.To ?? []).some((to) => to.Address?.toLowerCase() === recipientEmail.toLowerCase())
    );
    if (match?.ID) {
      const msgRes = await fetch(`${mailpitUrl}/api/v1/message/${match.ID}`);
      const msgJson = await msgRes.json();
      const otpMatch = /\b(\d{6})\b/.exec(msgJson.Text ?? "");
      if (otpMatch?.[1]) return otpMatch[1];
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for Mailpit OTP email for ${recipientEmail}`);
}

test("Phase 1 E2E: domain blocking, OTP replay protection, <18 purge, consents, and liveness cap", async () => {
  const { apiUrl, anonKey, serviceRoleKey, mailpitUrl } = getLocalSupabaseEnv();
  if (serviceRoleKey) {
    await clearLocalRateLimits(apiUrl, serviceRoleKey);
  }

  // Check if Edge Runtime is serving before running HTTP suite
  const collegeRes = await fetch(`${apiUrl}/rest/v1/colleges?slug=eq.example-dev-campus&select=id`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${anonKey}` },
  });
  assert.equal(collegeRes.status, 200);
  const colleges = await collegeRes.json();
  const collegeId = colleges[0]?.id;
  assert.ok(collegeId, "Expected example-dev-campus seed row");

  // 1. Fake domain & disposable domain blocked
  const fakeRes = await postFn(
    apiUrl,
    "auth-request-otp",
    { collegeId, email: "fake@gmail.com", deviceId: "dev-e2e-1" },
    anonKey
  );
  assert.equal(fakeRes.status, 400);
  assert.equal(fakeRes.json.errorCode, "INVALID_COLLEGE_EMAIL");

  const dispRes = await postFn(
    apiUrl,
    "auth-request-otp",
    { collegeId, email: "bot@mailinator.com", deviceId: "dev-e2e-2" },
    anonKey
  );
  assert.equal(dispRes.status, 400);
  assert.equal(dispRes.json.errorCode, "INVALID_COLLEGE_EMAIL");

  // 2. Under-18 flow: request OTP -> verify -> replay rejected -> <18 blocked & purged
  const minorEmail = `minor.${Date.now()}@example-dev.edu.in`;
  const minorReq = await postFn(
    apiUrl,
    "auth-request-otp",
    { collegeId, email: minorEmail, deviceId: `minor-dev-${Date.now()}` },
    anonKey
  );
  assert.equal(minorReq.status, 200);

  const minorOtp = await fetchLatestOtpFromMailpit(mailpitUrl, minorEmail);
  const minorVerify = await postFn(
    apiUrl,
    "auth-verify-otp",
    { collegeId, email: minorEmail, code: minorOtp },
    anonKey
  );
  assert.equal(minorVerify.status, 200);
  const minorToken = minorVerify.json.session?.access_token;
  assert.ok(minorToken);

  // Replay same OTP must fail
  const replayRes = await postFn(
    apiUrl,
    "auth-verify-otp",
    { collegeId, email: minorEmail, code: minorOtp },
    anonKey
  );
  assert.equal(replayRes.status, 400);

  // Under-18 DOB must hard-block and delete user
  const under18Res = await postFn(
    apiUrl,
    "onboarding-age-and-consent",
    { action: "check_age", dob: "2010-05-10", legalRegionCode: "IN" },
    minorToken
  );
  assert.equal(under18Res.status, 403);
  assert.equal(under18Res.json.errorCode, "UNDERAGE_BLOCKED");

  // Subsequent OTP attempt by blocked minor email must stay blocked
  const blockedRetry = await postFn(
    apiUrl,
    "auth-request-otp",
    { collegeId, email: minorEmail, deviceId: "another-device-id" },
    anonKey
  );
  assert.equal(blockedRetry.status, 403);
  assert.equal(blockedRetry.json.errorCode, "ELIGIBILITY_BLOCKED");

  // 3. Adult flow: OTP -> 18+ & unbundled consents -> liveness borderline -> pass -> 24h cap
  const adultEmail = `adult.${Date.now()}@example-dev.edu.in`;
  const adultReq = await postFn(
    apiUrl,
    "auth-request-otp",
    { collegeId, email: adultEmail, deviceId: `adult-dev-${Date.now()}` },
    anonKey
  );
  assert.equal(adultReq.status, 200);

  const adultOtp = await fetchLatestOtpFromMailpit(mailpitUrl, adultEmail);
  const adultVerify = await postFn(
    apiUrl,
    "auth-verify-otp",
    { collegeId, email: adultEmail, code: adultOtp },
    anonKey
  );
  assert.equal(adultVerify.status, 200);
  const adultToken = adultVerify.json.session?.access_token;
  assert.ok(adultToken);

  const ageConsentRes = await postFn(
    apiUrl,
    "onboarding-age-and-consent",
    {
      action: "submit_age_and_consents",
      dob: "2003-04-12",
      legalRegionCode: "IN",
      consents: {
        terms_and_guidelines: true,
        dpdp_privacy_notice: true,
        live_selfie_verification: true,
      },
    },
    adultToken
  );
  assert.equal(ageConsentRes.status, 200);
  assert.equal(ageConsentRes.json.nextStep, "pending_selfie");

  // Attempt 1: borderline -> manual_review_liveness (not verified)
  const s1 = await postFn(apiUrl, "verification-liveness", { action: "create_session" }, adultToken);
  assert.equal(s1.status, 200);
  const e1 = await postFn(
    apiUrl,
    "verification-liveness",
    { action: "evaluate_session", sessionRef: s1.json.sessionRef, devOutcomeHint: "borderline" },
    adultToken
  );
  assert.equal(e1.status, 200);
  assert.equal(e1.json.verificationStatus, "borderline_review");
  assert.equal(e1.json.isVerified, false);

  // Attempt 2: pass -> verified
  const s2 = await postFn(apiUrl, "verification-liveness", { action: "create_session" }, adultToken);
  const e2 = await postFn(
    apiUrl,
    "verification-liveness",
    { action: "evaluate_session", sessionRef: s2.json.sessionRef, devOutcomeHint: "pass" },
    adultToken
  );
  assert.equal(e2.status, 200);
  assert.equal(e2.json.verificationStatus, "passed");
  assert.equal(e2.json.isVerified, true);

  // Attempt 3: fail, then Attempt 4 must hit 24h cap (429)
  const s3 = await postFn(apiUrl, "verification-liveness", { action: "create_session" }, adultToken);
  const e3 = await postFn(
    apiUrl,
    "verification-liveness",
    { action: "evaluate_session", sessionRef: s3.json.sessionRef, devOutcomeHint: "fail" },
    adultToken
  );
  assert.equal(e3.status, 200);

  const s4 = await postFn(apiUrl, "verification-liveness", { action: "create_session" }, adultToken);
  assert.equal(s4.status, 429);
  assert.equal(s4.json.errorCode, "DAILY_ATTEMPT_LIMIT");
});
