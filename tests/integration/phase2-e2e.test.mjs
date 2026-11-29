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

function makeJpegWithExifBase64() {
  const exif = new TextEncoder().encode("Exif\0\0GPS_18.4922_74.0255");
  const len = 2 + exif.length;
  const bytes = new Uint8Array([
    0xff, 0xd8,
    0xff, 0xe0, 0x00, 0x06, 0x4a, 0x46, 0x49, 0x46,
    0xff, 0xe1, (len >> 8) & 0xff, len & 0xff, ...exif,
    0xff, 0xda, 0x00, 0x04, 0x01, 0x02, 0x11, 0x22, 0xff, 0xd9,
  ]);
  return Buffer.from(bytes).toString("base64");
}

async function createOnboardedStudent(env, slug, domain, label, verifySelfie = true) {
  const colRes = await fetch(`${env.apiUrl}/rest/v1/colleges?slug=eq.${slug}&select=id`, {
    headers: { apikey: env.anonKey, Authorization: `Bearer ${env.anonKey}` },
  });
  const colleges = await colRes.json();
  const collegeId = colleges[0]?.id;
  assert.ok(collegeId, `Missing seeded college ${slug}`);

  const email = `${label}.${Date.now()}.${Math.floor(Math.random() * 1000)}@${domain}`;
  const deviceId = `dev-${label}-${Date.now()}`;
  const req = await postFn(env.apiUrl, "auth-request-otp", { collegeId, email, deviceId }, env.anonKey);
  assert.equal(req.status, 200);
  const otp = await fetchOtp(env.mailpitUrl, email);
  const ver = await postFn(env.apiUrl, "auth-verify-otp", { collegeId, email, code: otp, deviceId }, env.anonKey);
  assert.equal(ver.status, 200);
  const token = ver.json.session.access_token;
  const userId = ver.json.userId;

  const consent = await postFn(
    env.apiUrl,
    "onboarding-age-and-consent",
    {
      action: "submit_age_and_consents",
      dob: "2003-08-15",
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

  if (verifySelfie) {
    const s = await postFn(env.apiUrl, "verification-liveness", { action: "create_session" }, token);
    const e = await postFn(
      env.apiUrl,
      "verification-liveness",
      { action: "evaluate_session", sessionRef: s.json.sessionRef, devOutcomeHint: "pass" },
      token
    );
    assert.equal(e.json.isVerified, true);
  }

  return { token, userId, collegeId };
}

test("Phase 2 E2E: EXIF stripping, NSFW/face rejection, private bucket blocking, multi-university view, and badge revocation", async () => {
  const env = getLocalSupabaseEnv();
  if (env.apiUrl.includes("127.0.0.1") || env.apiUrl.includes("localhost")) {
    await fetch(`${env.apiUrl}/rest/v1/rate_limits?bucket_key=neq.__never__`, {
      method: "DELETE",
      headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` },
    });
  }
  const imgB64 = makeJpegWithExifBase64();

  const userA = await createOnboardedStudent(env, "mit-adt-pune", "mituniversity.edu.in", "mit_a", true);
  const userB = await createOnboardedStudent(
    env,
    "example-partner-campus",
    "partner-dev.edu.in",
    "partner_b",
    true
  );
  const userCUnverified = await createOnboardedStudent(
    env,
    "example-dev-campus",
    "example-dev.edu.in",
    "unverified_c",
    false
  );

  // 1. Reject NSFW upload and non-1-face slot #1 upload
  const nsfwRes = await postFn(
    env.apiUrl,
    "profile-photo-upload",
    { position: 2, imageBase64: imgB64, devModerationHint: "reject_nsfw" },
    userB.token
  );
  assert.equal(nsfwRes.status, 400);
  assert.equal(nsfwRes.json.errorCode, "MODERATION_REJECTED");

  const noFaceRes = await postFn(
    env.apiUrl,
    "profile-photo-upload",
    { position: 1, imageBase64: imgB64, devModerationHint: "no_face" },
    userB.token
  );
  assert.equal(noFaceRes.status, 400);
  assert.equal(noFaceRes.json.errorCode, "PRIMARY_PHOTO_FACE_REQUIRED");

  // 2. Upload 3 clean photos for User A and User B
  const bPhotos = [];
  for (const pos of [1, 2, 3]) {
    const upA = await postFn(
      env.apiUrl,
      "profile-photo-upload",
      { position: pos, imageBase64: imgB64 },
      userA.token
    );
    assert.equal(upA.status, 200);
    assert.equal(upA.json.photo.exifStripped, true);

    const upB = await postFn(
      env.apiUrl,
      "profile-photo-upload",
      { position: pos, imageBase64: imgB64 },
      userB.token
    );
    assert.equal(upB.status, 200);
    bPhotos.push(upB.json.photo);
  }

  // 3. Upsert profiles & preferences
  const upsertPayload = (name, branch, gender, showMe) => ({
    displayName: name,
    graduationYear: 2027,
    branch,
    intents: ["dating", "friends_first"],
    languages: ["en", "hi"],
    gender,
    showMe,
    pronouns: null,
    city: "Pune",
    cityArea: "Loni Kalbhor",
    universityScope: "all_universities",
    cityScope: "same_city",
    interestIds: ["coffee_walks", "indie_music", "badminton", "hackathons", "street_food"],
    promptAnswers: [
      { promptId: "sunday_afternoon", position: 1, answer: "Walking around campus with iced coffee." },
      { promptId: "study_spot", position: 2, answer: "Third floor quiet corner near windows." },
      { promptId: "green_flag", position: 3, answer: "Shows up on time and laughs easily." },
    ],
  });

  const saveA = await postFn(env.apiUrl, "profile-upsert", upsertPayload("Aarav", "CSE", "man", "women"), userA.token);
  assert.equal(saveA.status, 200);
  assert.equal(saveA.json.isComplete, true);

  const saveB = await postFn(env.apiUrl, "profile-upsert", upsertPayload("Diya", "Design", "woman", "men"), userB.token);
  assert.equal(saveB.status, 200);
  assert.equal(saveB.json.isComplete, true);

  // 4. Verify stored object has EXIF GPS bytes stripped and cannot be fetched directly without a signed URL
  const metaRes = await fetch(
    `${env.apiUrl}/rest/v1/profile_photos?id=eq.${bPhotos[0].id}&select=storage_path`,
    { headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` } }
  );
  const metaRows = await metaRes.json();
  const storagePath = metaRows[0].storage_path;

  const publicFetch = await fetch(`${env.apiUrl}/storage/v1/object/public/profile-photos/${storagePath}`);
  assert.notEqual(publicFetch.status, 200);

  const directAuthFetch = await fetch(`${env.apiUrl}/storage/v1/object/profile-photos/${storagePath}`, {
    headers: { apikey: env.anonKey, Authorization: `Bearer ${userA.token}` },
  });
  assert.notEqual(directAuthFetch.status, 200);

  // Unverified User C cannot request signed URL for User B
  const unverifiedUrlRes = await postFn(
    env.apiUrl,
    "profile-photo-url",
    { photoId: bPhotos[0].id },
    userCUnverified.token
  );
  assert.equal(unverifiedUrlRes.status, 404);

  // 5. Verified User A (MIT-ADT) CAN view User B (Partner University) profile & get authorized signed URL
  const signedRes = await postFn(env.apiUrl, "profile-photo-url", { photoId: bPhotos[0].id }, userA.token);
  assert.equal(signedRes.status, 200);
  assert.equal(signedRes.json.expiresInSeconds, 120);

  const fetchedPhoto = await fetch(signedRes.json.signedUrl);
  assert.equal(fetchedPhoto.status, 200);
  const fetchedBytes = new Uint8Array(await fetchedPhoto.arrayBuffer());
  assert.equal(new TextDecoder().decode(fetchedBytes).includes("GPS_18.4922"), false);

  const viewB = await postFn(env.apiUrl, "profile-view", { targetUserId: userB.userId }, userA.token);
  assert.equal(viewB.status, 200);
  assert.equal(viewB.json.profile.verifiedUniversity.name, "Example Partner Campus (Multi-University Test Fixture)");
  assert.equal(viewB.json.profile.showMe, undefined);

  // 6. Replacing primary photo #1 revokes verified badge for re-verification
  const replaceRes = await postFn(
    env.apiUrl,
    "profile-photo-upload",
    { position: 1, imageBase64: imgB64 },
    userA.token
  );
  assert.equal(replaceRes.status, 200);
  assert.equal(replaceRes.json.badgeRevoked, true);
});
