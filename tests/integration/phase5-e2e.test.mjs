import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import test from "node:test";

function getLocalSupabaseEnv() {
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

async function postFn(apiUrl, fnName, body, token, anonKey = token) {
  const res = await fetch(`${apiUrl}/functions/v1/${fnName}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: anonKey,
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  return { status: res.status, json };
}

async function fetchOtp(mailpitUrl, email, textMustContain = null) {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(`${mailpitUrl}/api/v1/messages`);
    const list = await res.json();
    const candidates = (list.messages ?? [])
      .filter((m) => (m.To ?? []).some((t) => t.Address?.toLowerCase() === email.toLowerCase()))
      .sort((a, b) => new Date(b.Created).getTime() - new Date(a.Created).getTime());

    for (const match of candidates) {
      const msgRes = await fetch(`${mailpitUrl}/api/v1/message/${match.ID}`);
      const msg = await msgRes.json();
      const body = msg.Text ?? "";
      if (textMustContain && !body.includes(textMustContain)) continue;
      const otp = /\b(\d{6})\b/.exec(body);
      if (otp?.[1]) return otp[1];
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for OTP for ${email}`);
}

async function waitForMailpitSubject(mailpitUrl, email, subjectContains) {
  for (let i = 0; i < 20; i++) {
    const res = await fetch(`${mailpitUrl}/api/v1/messages`);
    const list = await res.json();
    const match = (list.messages ?? []).find(
      (m) =>
        (m.To ?? []).some((t) => t.Address?.toLowerCase() === email.toLowerCase()) &&
        String(m.Subject ?? "").includes(subjectContains)
    );
    if (match) return match;
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for email "${subjectContains}" for ${email}`);
}

function generateTotpCode(base32Secret, offsetSteps = 0) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const clean = base32Secret.toUpperCase().replace(/[^A-Z2-7]/g, "");
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const ch of clean) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const key = Buffer.from(bytes);
  const step = Math.floor(Date.now() / 1000 / 30) + offsetSteps;
  const counter = Buffer.alloc(8);
  counter.writeUInt32BE(Math.floor(step / 0x100000000), 0);
  counter.writeUInt32BE(step >>> 0, 4);

  const hmac = crypto.createHmac("sha1", key).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return String(binary % 1000000).padStart(6, "0");
}

function makeJpegBase64() {
  const bytes = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46,
    0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22,
    0xff, 0xd9,
  ]);
  return Buffer.from(bytes).toString("base64");
}

async function createCompleteStudent(env, opts) {
  const colRes = await fetch(`${env.apiUrl}/rest/v1/colleges?slug=eq.${opts.slug}&select=id`, {
    headers: { apikey: env.anonKey, Authorization: `Bearer ${env.anonKey}` },
  });
  const colleges = await colRes.json();
  const collegeId = colleges[0]?.id;
  assert.ok(collegeId, `Missing seeded college ${opts.slug}`);

  const email = `${opts.label}.${Date.now()}.${Math.floor(Math.random() * 10000)}@${opts.domain}`;
  const deviceId = `p5-dev-${opts.label}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

  const req = await postFn(env.apiUrl, "auth-request-otp", { collegeId, email, deviceId }, env.anonKey);
  assert.equal(req.status, 200);
  const otp = await fetchOtp(env.mailpitUrl, email);
  const ver = await postFn(
    env.apiUrl,
    "auth-verify-otp",
    { collegeId, email, code: otp, deviceId },
    env.anonKey
  );
  assert.equal(ver.status, 200);
  const token = ver.json.session.access_token;
  const userId = ver.json.userId;

  const consent = await postFn(
    env.apiUrl,
    "onboarding-age-and-consent",
    {
      action: "submit_age_and_consents",
      dob: "2003-07-12",
      legalRegionCode: "IN",
      consents: {
        terms_and_guidelines: true,
        dpdp_privacy_notice: true,
        live_selfie_verification: true,
      },
    },
    token,
    env.anonKey
  );
  assert.equal(consent.status, 200);

  const livenessStart = await postFn(env.apiUrl, "verification-liveness", { action: "create_session" }, token, env.anonKey);
  const livenessEnd = await postFn(
    env.apiUrl,
    "verification-liveness",
    { action: "evaluate_session", sessionRef: livenessStart.json.sessionRef, devOutcomeHint: "pass" },
    token,
    env.anonKey
  );
  assert.equal(livenessEnd.json.isVerified, true);

  const imgB64 = makeJpegBase64();
  const photos = [];
  for (const pos of [1, 2, 3]) {
    const up = await postFn(
      env.apiUrl,
      "profile-photo-upload",
      { position: pos, imageBase64: imgB64 },
      token,
      env.anonKey
    );
    assert.equal(up.status, 200);
    photos.push(up.json.photo);
  }

  const upsert = await postFn(
    env.apiUrl,
    "profile-upsert",
    {
      displayName: opts.displayName,
      graduationYear: 2026,
      branch: "Computer Science",
      intents: ["dating", "friends_first"],
      languages: ["en", "hi"],
      gender: opts.gender,
      showMe: opts.showMe,
      pronouns: null,
      universityScope: "all_universities",
      cityScope: "same_city",
      city: "Pune",
      cityArea: "Loni Kalbhor",
      interestIds: ["coffee_walks", "indie_music", "badminton", "hackathons", "street_food"],
      promptAnswers: [
        { promptId: "sunday_afternoon", position: 1, answer: "Walking around campus." },
        { promptId: "study_spot", position: 2, answer: "Library courtyard." },
        { promptId: "green_flag", position: 3, answer: "Kindness and honesty." },
      ],
    },
    token,
    env.anonKey
  );
  assert.equal(upsert.status, 200);
  return { token, userId, email, collegeId, photos };
}

test("Phase 5 E2E: 2FA Admin Console (TOTP AAL2), Blurred Media Unblur, Audit Logs, DPDP Export & Web/In-App Deletion (F-22)", async () => {
  const env = getLocalSupabaseEnv();
  if (env.apiUrl.includes("127.0.0.1") || env.apiUrl.includes("localhost")) {
    await fetch(`${env.apiUrl}/rest/v1/rate_limits?bucket_key=neq.__never__`, {
      method: "DELETE",
      headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` },
    });
  }

  const ref = (tag) => ["p5", tag, Math.floor(Math.random() * 1e6)].join("_");

  const modUser = await createCompleteStudent(env, {
    slug: "mit-adt-pune",
    domain: "mituniversity.edu.in",
    label: "p5_mod",
    displayName: "Moderator",
    gender: "woman",
    showMe: "everyone",
  });

  const reporterUser = await createCompleteStudent(env, {
    slug: "mit-adt-pune",
    domain: "mituniversity.edu.in",
    label: "p5_reporter",
    displayName: "Reporter",
    gender: "woman",
    showMe: "men",
  });

  const targetUser = await createCompleteStudent(env, {
    slug: "example-partner-campus",
    domain: "partner-dev.edu.in",
    label: "p5_target",
    displayName: "BadActor",
    gender: "man",
    showMe: "women",
  });

  // 1. Grant active moderator role to modUser (never admin); verify normal user & aal1 moderator blocked
  await fetch(`${env.apiUrl}/rest/v1/admin_roles`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: env.serviceRoleKey,
      Authorization: `Bearer ${env.serviceRoleKey}`,
    },
    body: JSON.stringify({
      user_id: modUser.userId,
      role: "moderator",
      is_active: true,
      granted_by: "e2e_seed",
    }),
  });

  const nonAdminTry = await postFn(
    env.apiUrl,
    "admin-console",
    { action: "summary" },
    reporterUser.token,
    env.anonKey
  );
  assert.equal(nonAdminTry.status, 403);
  assert.equal(nonAdminTry.json.errorCode, "FORBIDDEN_ROLE");

  const aal1ModTry = await postFn(
    env.apiUrl,
    "admin-console",
    { action: "summary" },
    modUser.token,
    env.anonKey
  );
  assert.equal(aal1ModTry.status, 403);
  assert.equal(aal1ModTry.json.errorCode, "MFA_REQUIRED");

  // 2. Upgrade modUser session to real TOTP AAL2 via Supabase Auth MFA endpoints
  const enrollRes = await fetch(`${env.apiUrl}/auth/v1/factors`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: env.anonKey,
      Authorization: `Bearer ${modUser.token}`,
    },
    body: JSON.stringify({ factor_type: "totp", friendly_name: "ModTOTP" }),
  });
  const enrolled = await enrollRes.json();
  assert.equal(enrollRes.status, 200);
  const factorId = enrolled.id;
  const totpSecret = enrolled.totp?.secret;
  assert.ok(factorId && totpSecret);

  const chalRes = await fetch(`${env.apiUrl}/auth/v1/factors/${factorId}/challenge`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: env.anonKey,
      Authorization: `Bearer ${modUser.token}`,
    },
    body: JSON.stringify({}),
  });
  const chal = await chalRes.json();
  assert.equal(chalRes.status, 200);

  let aal2Token = null;
  for (const offset of [0, -1, 1]) {
    const code = generateTotpCode(totpSecret, offset);
    const verRes = await fetch(`${env.apiUrl}/auth/v1/factors/${factorId}/verify`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        apikey: env.anonKey,
        Authorization: `Bearer ${modUser.token}`,
      },
      body: JSON.stringify({ challenge_id: chal.id, code }),
    });
    const verJson = await verRes.json();
    if (verRes.ok && verJson.access_token) {
      aal2Token = verJson.access_token;
      break;
    }
  }
  assert.ok(aal2Token, "Failed to verify real TOTP MFA for AAL2 session");

  // 3. Submit a P1 report and review queue, blurred-by-default media, audited unblur, permanent ban, and observability
  const repRes = await postFn(
    env.apiUrl,
    "safety-report",
    {
      reportedUserId: targetUser.userId,
      contextType: "drop",
      category: "ncii",
      details: "Test urgent report for queue review.",
      alsoBlock: true,
      idempotencyKey: ref("p5_rep"),
    },
    reporterUser.token,
    env.anonKey
  );
  assert.equal(repRes.status, 200);
  const reportId = repRes.json.reportId;

  const summary = await postFn(
    env.apiUrl,
    "admin-console",
    { action: "summary" },
    aal2Token,
    env.anonKey
  );
  assert.equal(summary.status, 200);
  assert.equal(summary.json.role, "moderator");
  assert.ok(summary.json.metrics.p1OpenReports >= 1);
  assert.ok(summary.json.metrics.verifiedUsers >= 3);

  const queueRes = await postFn(
    env.apiUrl,
    "admin-console",
    { action: "list_queue", limit: 20 },
    aal2Token,
    env.anonKey
  );
  assert.equal(queueRes.status, 200);
  const queuedItem = queueRes.json.queue.find((q) => q.reportId === reportId);
  assert.ok(queuedItem);
  assert.equal(queuedItem.blurByDefault, true);
  assert.equal(queuedItem.hasMedia, true);
  assert.equal("email" in queuedItem, false);

  const unblurRes = await postFn(
    env.apiUrl,
    "admin-console",
    { action: "review_media_unblur", reportId, reportedUserId: targetUser.userId },
    aal2Token,
    env.anonKey
  );
  assert.equal(unblurRes.status, 200);
  assert.equal(unblurRes.json.photos.length, 3);
  assert.ok(unblurRes.json.photos[0].signedUrl);

  const banDecision = await postFn(
    env.apiUrl,
    "admin-console",
    {
      action: "resolve_report",
      reportId,
      decision: "permanent_ban",
      reasonCode: "E2E_CONFIRMED_NCII",
    },
    aal2Token,
    env.anonKey
  );
  assert.equal(banDecision.status, 200);
  assert.equal(banDecision.json.status, "actioned");

  // Moderator cannot elevate roles (requires admin)
  const modRoleTry = await postFn(
    env.apiUrl,
    "admin-console",
    { action: "manage_role", targetUserId: reporterUser.userId, role: "admin", isActive: true },
    aal2Token,
    env.anonKey
  );
  assert.equal(modRoleTry.status, 403);
  assert.equal(modRoleTry.json.errorCode, "FORBIDDEN_ROLE");

  const auditRes = await postFn(
    env.apiUrl,
    "admin-console",
    { action: "list_audit_logs", limit: 15 },
    aal2Token,
    env.anonKey
  );
  assert.equal(auditRes.status, 200);
  assert.ok(auditRes.json.logs.some((l) => l.action === "admin_media_unblurred"));
  assert.ok(auditRes.json.logs.some((l) => l.action === "admin_report_permanent_ban"));

  // 4. Web deletion flow (F-22) on banned targetUser -> removes storage/auth + preserves ban ledger
  const unknownWebReq = await postFn(
    env.apiUrl,
    "account-delete-web",
    { action: "request_web_deletion", email: "nobody@mituniversity.edu.in" },
    env.anonKey
  );
  assert.equal(unknownWebReq.status, 200);

  const webReq = await postFn(
    env.apiUrl,
    "account-delete-web",
    { action: "request_web_deletion", email: targetUser.email },
    env.anonKey
  );
  assert.equal(webReq.status, 200);
  assert.equal(webReq.json.message, unknownWebReq.json.message);

  const delOtp = await fetchOtp(env.mailpitUrl, targetUser.email, "Account Deletion Confirmation");
  const webConfirm = await postFn(
    env.apiUrl,
    "account-delete-web",
    {
      action: "confirm_web_deletion",
      email: targetUser.email,
      code: delOtp,
      reason: "Closing account",
      idempotencyKey: ref("webdel"),
    },
    env.anonKey
  );
  assert.equal(webConfirm.status, 200);
  assert.equal(webConfirm.json.status, "completed");
  assert.equal(webConfirm.json.deletedStorageObjects, 3);

  await waitForMailpitSubject(env.mailpitUrl, targetUser.email, "Your Uni-Meet account has been deleted");

  // Confirm auth.users entry is gone
  const authCheck = await fetch(`${env.apiUrl}/auth/v1/admin/users/${targetUser.userId}`, {
    headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` },
  });
  assert.equal(authCheck.status, 404);

  // Confirm permanently banned user CANNOT re-register after deleting their account
  const evadeTry = await postFn(
    env.apiUrl,
    "auth-request-otp",
    { collegeId: targetUser.collegeId, email: targetUser.email, deviceId: "evade-dev-1" },
    env.anonKey
  );
  assert.equal(evadeTry.status, 403);
  assert.equal(evadeTry.json.errorCode, "ELIGIBILITY_BLOCKED");

  // 5. In-app DPDP export + deletion on clean reporterUser -> storage purged AND clean re-signup allowed
  const exportRes = await postFn(
    env.apiUrl,
    "account-privacy",
    { action: "export_my_data" },
    reporterUser.token,
    env.anonKey
  );
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.json.data.profile.display_name, "Reporter");

  const inAppDel = await postFn(
    env.apiUrl,
    "account-privacy",
    {
      action: "delete_account",
      confirmationText: "DELETE",
      reason: "Done testing",
      idempotencyKey: ref("appdel"),
    },
    reporterUser.token,
    env.anonKey
  );
  assert.equal(inAppDel.status, 200);
  assert.equal(inAppDel.json.status, "completed");
  assert.equal(inAppDel.json.deletedStorageObjects, 3);

  const authCheckClean = await fetch(`${env.apiUrl}/auth/v1/admin/users/${reporterUser.userId}`, {
    headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` },
  });
  assert.equal(authCheckClean.status, 404);

  // Clear local rate_limits before clean re-signup check
  if (env.apiUrl.includes("127.0.0.1") || env.apiUrl.includes("localhost")) {
    await fetch(`${env.apiUrl}/rest/v1/rate_limits?bucket_key=neq.__never__`, {
      method: "DELETE",
      headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` },
    });
  }

  const cleanReSignup = await postFn(
    env.apiUrl,
    "auth-request-otp",
    { collegeId: reporterUser.collegeId, email: reporterUser.email, deviceId: "clean-rejoin-dev" },
    env.anonKey
  );
  assert.equal(cleanReSignup.status, 200);
});
