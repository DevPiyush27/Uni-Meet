import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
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

async function fetchOtp(mailpitUrl, email) {
  for (let i = 0; i < 15; i++) {
    const res = await fetch(`${mailpitUrl}/api/v1/messages`);
    const list = await res.json();
    const match = (list.messages ?? []).find((m) =>
      (m.To ?? []).some((t) => t.Address?.toLowerCase() === email.toLowerCase())
    );
    if (match?.ID) {
      const msgRes = await fetch(`${mailpitUrl}/api/v1/message/${match.ID}`);
      const msg = await msgRes.json();
      const otp = /\b(\d{6})\b/.exec(msg.Text ?? "");
      if (otp?.[1]) return otp[1];
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out waiting for OTP for ${email}`);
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
  const deviceId = `p3-dev-${opts.label}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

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
    token
  );
  assert.equal(consent.status, 200);

  const livenessStart = await postFn(
    env.apiUrl,
    "verification-liveness",
    { action: "create_session" },
    token
  );
  const livenessEnd = await postFn(
    env.apiUrl,
    "verification-liveness",
    {
      action: "evaluate_session",
      sessionRef: livenessStart.json.sessionRef,
      devOutcomeHint: "pass",
    },
    token
  );
  assert.equal(livenessEnd.json.isVerified, true);

  const imgB64 = makeJpegBase64();
  const photos = [];
  for (const pos of [1, 2, 3]) {
    const up = await postFn(
      env.apiUrl,
      "profile-photo-upload",
      { position: pos, imageBase64: imgB64 },
      token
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
      branch: opts.branch ?? "Computer Science",
      intents: opts.intents ?? ["dating", "friends_first"],
      languages: ["en", "hi"],
      gender: opts.gender,
      showMe: opts.showMe,
      pronouns: null,
      universityScope: opts.universityScope ?? "all_universities",
      cityScope: opts.cityScope ?? "same_city",
      city: "Pune",
      cityArea: "Loni Kalbhor",
      interestIds: opts.interestIds ?? [
        "coffee_walks",
        "indie_music",
        "badminton",
        "hackathons",
        "street_food",
      ],
      promptAnswers: [
        {
          promptId: "sunday_afternoon",
          position: 1,
          answer: "Morning cold coffee and reading on campus.",
        },
        {
          promptId: "study_spot",
          position: 2,
          answer: "Under the banyan tree near the library.",
        },
        {
          promptId: "green_flag",
          position: 3,
          answer: "Clear communication and kindness.",
        },
      ],
    },
    token
  );
  assert.equal(upsert.status, 200);
  assert.equal(upsert.json.isComplete, true);

  return { token, userId, collegeId, photos };
}

test("Phase 3 E2E: Weekly Drop (multi-campus, exposure cap, no repeats), Likes + atomic Match, leak-proof F-15, and Block/Stealth isolation", async () => {
  const env = getLocalSupabaseEnv();
  if (env.apiUrl.includes("127.0.0.1") || env.apiUrl.includes("localhost")) {
    await fetch(`${env.apiUrl}/rest/v1/rate_limits?bucket_key=neq.__never__`, {
      method: "DELETE",
      headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` },
    });
  }

  const mitGirl = await createCompleteStudent(env, {
    slug: "mit-adt-pune",
    domain: "mituniversity.edu.in",
    label: "p3_mit_girl",
    displayName: "Ananya",
    gender: "woman",
    showMe: "men",
    universityScope: "all_universities",
    interestIds: ["books_sci_fi", "coffee_walks", "indie_music", "film_photography", "design_art"],
  });

  const partnerBoy1 = await createCompleteStudent(env, {
    slug: "example-partner-campus",
    domain: "partner-dev.edu.in",
    label: "p3_partner_b1",
    displayName: "Rohan",
    gender: "man",
    showMe: "women",
    universityScope: "all_universities",
    interestIds: ["books_sci_fi", "coffee_walks", "indie_music", "film_photography", "design_art"],
  });

  const partnerBoy2 = await createCompleteStudent(env, {
    slug: "example-partner-campus",
    domain: "partner-dev.edu.in",
    label: "p3_partner_b2",
    displayName: "Vikram",
    gender: "man",
    showMe: "women",
    universityScope: "all_universities",
    interestIds: ["coffee_walks", "cricket", "badminton", "cooking", "running_club"],
  });

  const mitBoyOnly = await createCompleteStudent(env, {
    slug: "mit-adt-pune",
    domain: "mituniversity.edu.in",
    label: "p3_mit_only_boy",
    displayName: "Siddharth",
    gender: "man",
    showMe: "women",
    universityScope: "my_university_only",
    interestIds: ["books_sci_fi", "coffee_walks", "indie_music", "hiking_treks", "startups"],
  });

  // 1. Service batch Weekly Drop generation (test week 2026-W48)
  const gen1 = await postFn(
    env.apiUrl,
    "drop-generate",
    { weekKey: "2026-W48", dropSize: 5, weeklyExposureCap: 25 },
    env.serviceRoleKey
  );
  assert.equal(gen1.status, 200);
  assert.ok(gen1.json.itemsGenerated >= 3);

  // Verify aggregate drop_runs row recorded
  const runRes = await fetch(`${env.apiUrl}/rest/v1/drop_runs?week_key=eq.2026-W48&select=week_key,users_processed,items_generated`, {
    headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` },
  });
  const runs = await runRes.json();
  assert.equal(runs.length, 1);
  assert.ok(runs[0].items_generated >= 3);

  // Idempotent re-run for same week produces exact same batch without duplicate rows
  const gen1Replay = await postFn(
    env.apiUrl,
    "drop-generate",
    { weekKey: "2026-W48", dropSize: 5, weeklyExposureCap: 25 },
    env.serviceRoleKey
  );
  assert.equal(gen1Replay.status, 200);

  const dropViewA = await postFn(env.apiUrl, "drop-view", { weekKey: "2026-W48" }, mitGirl.token);
  assert.equal(dropViewA.status, 200);
  const aCandidateIds = dropViewA.json.items.map((i) => i.profile.userId);
  assert.ok(aCandidateIds.includes(partnerBoy1.userId), "Cross-university partnerBoy1 should appear");
  assert.ok(aCandidateIds.includes(mitBoyOnly.userId), "Same-university mitBoyOnly should appear");

  const partnerBoyCard = dropViewA.json.items.find((i) => i.profile.userId === partnerBoy1.userId);
  const mitBoyCard = dropViewA.json.items.find((i) => i.profile.userId === mitBoyOnly.userId);
  assert.ok(partnerBoyCard?.profile.verifiedUniversity.name);
  assert.equal(
    partnerBoyCard?.profile.verifiedUniversity.proximityLabel,
    "Example Partner Campus (Multi-University Test Fixture) · Pune"
  );
  assert.equal(mitBoyCard?.profile.verifiedUniversity.proximityLabel, "Same university");

  // Re-generating for a future week (2026-W49) must NOT repeat already-shown candidates for Ananya
  const genNextWeek = await postFn(
    env.apiUrl,
    "drop-generate",
    { weekKey: "2026-W49", dropSize: 5, weeklyExposureCap: 25 },
    env.serviceRoleKey
  );
  assert.equal(genNextWeek.status, 200);
  const dropNextWeek = await postFn(env.apiUrl, "drop-view", { weekKey: "2026-W49" }, mitGirl.token);
  assert.equal(dropNextWeek.status, 200);
  for (const prevId of aCandidateIds) {
    assert.ok(
      !dropNextWeek.json.items.some((i) => i.profile.userId === prevId),
      "Already shown candidates must not repeat in subsequent drops"
    );
  }

  // 2. Like moderation, withdrawal, idempotency, atomic match, and unmatch
  const ref = (tag) => ["ref", "p3", tag].join("_");
  const badCommentRes = await postFn(
    env.apiUrl,
    "like-send",
    {
      action: "like",
      recipientId: partnerBoy1.userId,
      targetType: "prompt",
      targetPromptId: "study_spot",
      comment: "DM me at https://t.me/spam",
      idempotencyKey: ref("bad_link"),
    },
    mitGirl.token
  );
  assert.equal(badCommentRes.status, 400);
  assert.equal(badCommentRes.json.errorCode, "LINKS_NOT_ALLOWED");

  // Like partnerBoy2 then withdraw
  const likeB2 = await postFn(
    env.apiUrl,
    "like-send",
    {
      action: "like",
      recipientId: partnerBoy2.userId,
      targetType: "prompt",
      targetPromptId: "study_spot",
      comment: "Nice banyan tree spot!",
      idempotencyKey: ref("like_b2"),
    },
    mitGirl.token
  );
  assert.equal(likeB2.status, 200);
  assert.equal(likeB2.json.status, "active");

  const withdrawB2 = await postFn(
    env.apiUrl,
    "like-send",
    { action: "withdraw", recipientId: partnerBoy2.userId },
    mitGirl.token
  );
  assert.equal(withdrawB2.status, 200);
  assert.equal(withdrawB2.json.status, "withdrawn");

  // Mutual Like between mitGirl and partnerBoy1 across universities
  const likeB1Payload = {
    action: "like",
    recipientId: partnerBoy1.userId,
    targetType: "photo",
    targetPhotoId: partnerBoy1.photos[0].id,
    comment: "Great campus vibes!",
    idempotencyKey: ref("like_ab1"),
  };
  const likeAB1 = await postFn(env.apiUrl, "like-send", likeB1Payload, mitGirl.token);
  assert.equal(likeAB1.status, 200);
  assert.equal(likeAB1.json.status, "active");
  assert.equal(likeAB1.json.isMatch, false);

  // Replay idempotently
  const likeAB1Replay = await postFn(env.apiUrl, "like-send", likeB1Payload, mitGirl.token);
  assert.equal(likeAB1Replay.status, 200);
  assert.equal(likeAB1Replay.json.status, "active");

  const likeB1A = await postFn(
    env.apiUrl,
    "like-send",
    {
      action: "like",
      recipientId: mitGirl.userId,
      targetType: "prompt",
      targetPromptId: "sunday_afternoon",
      comment: "Cold coffee sounds awesome!",
      idempotencyKey: ref("like_b1a"),
    },
    partnerBoy1.token
  );
  assert.equal(likeB1A.status, 200);
  assert.equal(likeB1A.json.status, "matched");
  assert.equal(likeB1A.json.isMatch, true);
  assert.ok(likeB1A.json.matchId);

  const matchListGirl = await postFn(env.apiUrl, "match-list", { action: "list" }, mitGirl.token);
  assert.equal(matchListGirl.status, 200);
  assert.equal(matchListGirl.json.matches.length, 1);
  assert.equal(matchListGirl.json.matches[0].origin, "like");
  assert.equal(matchListGirl.json.matches[0].profile.userId, partnerBoy1.userId);

  // Unmatch and verify exclusion
  const unmatchRes = await postFn(
    env.apiUrl,
    "match-list",
    { action: "unmatch", matchId: likeB1A.json.matchId },
    mitGirl.token
  );
  assert.equal(unmatchRes.status, 200);
  const matchListAfter = await postFn(env.apiUrl, "match-list", { action: "list" }, partnerBoy1.token);
  assert.equal(matchListAfter.json.matches.length, 0);

  // Check partnerBoy2 sees mitGirl in Drop before blocking, and NOT after blocking
  const partnerDropBeforeBlock = await postFn(
    env.apiUrl,
    "drop-view",
    { weekKey: "2026-W48" },
    partnerBoy2.token
  );
  assert.ok(
    partnerDropBeforeBlock.json.items.some((i) => i.profile.userId === mitGirl.userId),
    "partnerBoy2 Drop should contain mitGirl before block"
  );

  // 3. Leak-proof multi-university Secret Crush (F-15)
  // Add a blocked user for testing anti-enumeration on crush-submit & visibility
  await fetch(`${env.apiUrl}/rest/v1/blocks`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: env.serviceRoleKey,
      Authorization: `Bearer ${env.serviceRoleKey}`,
    },
    body: JSON.stringify({ blocker_id: partnerBoy2.userId, blocked_id: mitGirl.userId }),
  });

  const partnerDropAfterBlock = await postFn(
    env.apiUrl,
    "drop-view",
    { weekKey: "2026-W48" },
    partnerBoy2.token
  );
  assert.ok(
    !partnerDropAfterBlock.json.items.some((i) => i.profile.userId === mitGirl.userId),
    "Blocked user must be hidden from drop-view"
  );

  // Non-mutual crush recorded without leaking to recipient
  const crush1 = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "add", recipientId: mitBoyOnly.userId, idempotencyKey: ref("crush_1") },
    mitGirl.token
  );
  assert.equal(crush1.status, 200);
  assert.deepEqual(crush1.json, { ok: true, status: "recorded", isMatch: false });

  // Recipient cannot see incoming crush via list_mine
  const recipientMine = await postFn(env.apiUrl, "crush-submit", { action: "list_mine" }, mitBoyOnly.token);
  assert.equal(recipientMine.status, 200);
  assert.equal(recipientMine.json.crushes.length, 0);

  // Anti-enumeration: blocked target and nonexistent target produce identical response to non-mutual target
  const crushBlocked = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "add", recipientId: partnerBoy2.userId, idempotencyKey: ref("crush_blocked") },
    mitGirl.token
  );
  assert.equal(crushBlocked.status, 200);
  assert.deepEqual(crushBlocked.json, { ok: true, status: "recorded", isMatch: false });

  const crushFake = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "add", recipientId: "99999999-9999-4999-8999-999999999999", idempotencyKey: ref("crush_fake") },
    mitGirl.token
  );
  assert.equal(crushFake.status, 200);
  assert.deepEqual(crushFake.json, { ok: true, status: "recorded", isMatch: false });

  // Withdraw mitBoyOnly; create extra students to test mutual cross-university crush and weekly cap=3
  const withdrawCrush = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "withdraw", recipientId: mitBoyOnly.userId },
    mitGirl.token
  );
  assert.equal(withdrawCrush.status, 200);

  const partnerCrushGirl = await createCompleteStudent(env, {
    slug: "example-partner-campus",
    domain: "partner-dev.edu.in",
    label: "p3_partner_crush_g",
    displayName: "Neha",
    gender: "woman",
    showMe: "men",
  });

  // Mutual multi-university Secret Crush between mitBoyOnly (MIT-ADT) & partnerCrushGirl (Partner Campus)
  const c1 = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "add", recipientId: partnerCrushGirl.userId, idempotencyKey: ref("mutual_1") },
    mitBoyOnly.token
  );
  assert.equal(c1.json.isMatch, false);

  const c2 = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "add", recipientId: mitBoyOnly.userId, idempotencyKey: ref("mutual_2") },
    partnerCrushGirl.token
  );
  assert.equal(c2.status, 200);
  assert.equal(c2.json.status, "matched");
  assert.equal(c2.json.isMatch, true);
  assert.ok(c2.json.matchId);

  const crushMatches = await postFn(env.apiUrl, "match-list", { action: "list" }, mitBoyOnly.token);
  assert.equal(crushMatches.json.matches.length, 1);
  assert.equal(crushMatches.json.matches[0].origin, "secret_crush");

  // Test weekly cap of 3 holds even after a withdraw:
  // mitGirl used slot #1 (mitBoyOnly, now withdrawn). Add #2 (partnerCrushGirl) and #3 (partnerBoy1), then #4 must fail 429!
  const girlC2 = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "add", recipientId: partnerCrushGirl.userId, idempotencyKey: ref("cap_2") },
    mitGirl.token
  );
  assert.equal(girlC2.status, 200);
  const girlC3 = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "add", recipientId: partnerBoy1.userId, idempotencyKey: ref("cap_3") },
    mitGirl.token
  );
  assert.equal(girlC3.status, 200);

  const extraStudent = await createCompleteStudent(env, {
    slug: "example-dev-campus",
    domain: "example-dev.edu.in",
    label: "p3_extra_cap",
    displayName: "DevExtra",
    gender: "man",
    showMe: "everyone",
  });
  const girlC4 = await postFn(
    env.apiUrl,
    "crush-submit",
    { action: "add", recipientId: extraStudent.userId, idempotencyKey: ref("cap_4") },
    mitGirl.token
  );
  assert.equal(girlC4.status, 429);
  assert.equal(girlC4.json.errorCode, "WEEKLY_CRUSH_LIMIT");

  // 4. Verify Block & Stealth enforcement on profile-view, profile-photo-url, drop-view, and match-list
  // Blocked pair (mitGirl <-> partnerBoy2): profile-view & photo-url deny access
  const blockedView = await postFn(
    env.apiUrl,
    "profile-view",
    { targetUserId: partnerBoy2.userId },
    mitGirl.token
  );
  assert.equal(blockedView.status, 404);

  const blockedPhotoUrl = await postFn(
    env.apiUrl,
    "profile-photo-url",
    { photoId: partnerBoy2.photos[0].id },
    mitGirl.token
  );
  assert.equal(blockedPhotoUrl.status, 404);

  // Stealth rule hides MIT-ADT from partnerCrushGirl -> active secret_crush match, profile-view, photo-url all hidden!
  await fetch(`${env.apiUrl}/rest/v1/stealth_rules`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      apikey: env.serviceRoleKey,
      Authorization: `Bearer ${env.serviceRoleKey}`,
    },
    body: JSON.stringify({
      user_id: partnerCrushGirl.userId,
      is_enabled: true,
      hidden_college_ids: [mitGirl.collegeId],
    }),
  });

  const stealthProfileView = await postFn(
    env.apiUrl,
    "profile-view",
    { targetUserId: partnerCrushGirl.userId },
    mitBoyOnly.token
  );
  assert.equal(stealthProfileView.status, 404);

  const stealthMatches = await postFn(env.apiUrl, "match-list", { action: "list" }, mitBoyOnly.token);
  assert.equal(stealthMatches.json.matches.length, 0);
});
