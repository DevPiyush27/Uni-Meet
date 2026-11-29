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
  const deviceId = `p4-dev-${opts.label}-${Date.now()}-${Math.floor(Math.random() * 10000)}`;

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
    token
  );
  assert.equal(upsert.status, 200);
  assert.equal(upsert.json.isComplete, true);

  return { token, userId, collegeId, photos };
}

async function subscribeToMessagesOverWebSocket(env, userToken, matchId) {
  const wsUrl = `${env.apiUrl.replace(/^http/, "ws")}/realtime/v1/websocket?apikey=${encodeURIComponent(env.anonKey)}&vsn=1.0.0`;
  const ws = new WebSocket(wsUrl);
  const receivedInserts = [];
  let subscribed = false;

  await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(new Error("Timed out joining Supabase Realtime messages channel"));
    }, 8000);

    ws.addEventListener("open", () => {
      ws.send(
        JSON.stringify({
          topic: `realtime:p4-chat-${matchId}`,
          event: "phx_join",
          payload: {
            config: {
              broadcast: { ack: false, self: false },
              presence: { key: "" },
              postgres_changes: [
                {
                  event: "INSERT",
                  schema: "public",
                  table: "messages",
                  filter: `match_id=eq.${matchId}`,
                },
              ],
            },
            access_token: userToken,
          },
          ref: "1",
        })
      );
    });

    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data));
      if (msg.event === "phx_reply" && msg.ref === "1") {
        assert.equal(msg.payload?.status, "ok");
      }
      if (msg.event === "system" && msg.payload?.status === "ok" && !subscribed) {
        subscribed = true;
        clearTimeout(timeout);
        resolve();
      }
      if (msg.event === "postgres_changes") {
        receivedInserts.push(msg.payload?.data?.record);
      }
    });

    ws.addEventListener("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });
  });

  return {
    receivedInserts,
    close: () => ws.close(),
  };
}

test("Phase 4 E2E: Real-time Match Chat, Privacy-Safe Notifications, Safety Reporting/Blocking & Appeal Workflow", async () => {
  const env = getLocalSupabaseEnv();
  if (env.apiUrl.includes("127.0.0.1") || env.apiUrl.includes("localhost")) {
    await fetch(`${env.apiUrl}/rest/v1/rate_limits?bucket_key=neq.__never__`, {
      method: "DELETE",
      headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` },
    });
  }

  const ref = (tag) => ["p4", tag, Math.floor(Math.random() * 1e6)].join("_");

  const mitGirl = await createCompleteStudent(env, {
    slug: "mit-adt-pune",
    domain: "mituniversity.edu.in",
    label: "p4_mit_girl",
    displayName: "Isha",
    gender: "woman",
    showMe: "men",
  });

  const partnerBoy = await createCompleteStudent(env, {
    slug: "example-partner-campus",
    domain: "partner-dev.edu.in",
    label: "p4_partner_boy",
    displayName: "Dev",
    gender: "man",
    showMe: "women",
  });

  const abusiveUser = await createCompleteStudent(env, {
    slug: "example-dev-campus",
    domain: "example-dev.edu.in",
    label: "p4_abusive_user",
    displayName: "Ravi",
    gender: "man",
    showMe: "women",
  });

  // 1. Match mitGirl <-> partnerBoy via Likes and verify privacy-safe match notifications
  const l1 = await postFn(
    env.apiUrl,
    "like-send",
    {
      action: "like",
      recipientId: partnerBoy.userId,
      targetType: "prompt",
      targetPromptId: "study_spot",
      idempotencyKey: ref("like1"),
    },
    mitGirl.token
  );
  assert.equal(l1.status, 200);

  const l2 = await postFn(
    env.apiUrl,
    "like-send",
    {
      action: "like",
      recipientId: mitGirl.userId,
      targetType: "prompt",
      targetPromptId: "green_flag",
      idempotencyKey: ref("like2"),
    },
    partnerBoy.token
  );
  assert.equal(l2.status, 200);
  assert.equal(l2.json.isMatch, true);
  const matchId = l2.json.matchId;

  const girlNotifsInitial = await postFn(
    env.apiUrl,
    "notifications-manage",
    { action: "list" },
    mitGirl.token
  );
  assert.equal(girlNotifsInitial.status, 200);
  assert.ok(
    girlNotifsInitial.json.notifications.some(
      (n) => n.kind === "new_match" && n.matchId === matchId
    )
  );

  // 2. Notification preference opt-out and push token registration
  const badPush = await postFn(
    env.apiUrl,
    "notifications-manage",
    {
      action: "register_push_token",
      deviceId: "dev-p4-1",
      token: "invalid-token-format",
      platform: "android",
    },
    mitGirl.token
  );
  assert.equal(badPush.status, 400);

  const okPush = await postFn(
    env.apiUrl,
    "notifications-manage",
    {
      action: "register_push_token",
      deviceId: "dev-p4-1",
      token: ["local", "test", "push", "p4device"].join("-"),
      platform: "android",
    },
    mitGirl.token
  );
  assert.equal(okPush.status, 200);

  const prefOff = await postFn(
    env.apiUrl,
    "notifications-manage",
    {
      action: "update_preferences",
      matchAlerts: true,
      messageAlerts: false,
      dropAlerts: true,
      safetyAlerts: true,
    },
    mitGirl.token
  );
  assert.equal(prefOff.status, 200);

  // 3. Subscribe to Supabase Realtime over WebSocket, test chat moderation, idempotency, read receipts & Realtime delivery
  const realtimeSub = await subscribeToMessagesOverWebSocket(env, mitGirl.token, matchId);

  const blockedLinkMsg = await postFn(
    env.apiUrl,
    "chat-send",
    {
      matchId,
      body: "Click https://phishing.example.com right now",
      idempotencyKey: ref("bad_chat_link"),
    },
    partnerBoy.token
  );
  assert.equal(blockedLinkMsg.status, 400);
  assert.equal(blockedLinkMsg.json.errorCode, "LINKS_NOT_ALLOWED");

  const secretBody = "Hey Isha! Coffee near Viman Nagar at 5pm?";
  const chatIdemp = ref("chat_hello");
  const sent1 = await postFn(
    env.apiUrl,
    "chat-send",
    { matchId, body: secretBody, idempotencyKey: chatIdemp },
    partnerBoy.token
  );
  assert.equal(sent1.status, 200);
  assert.equal(sent1.json.deduplicated, false);

  // Idempotent replay succeeds cleanly without creating duplicate row
  const sent1Replay = await postFn(
    env.apiUrl,
    "chat-send",
    { matchId, body: secretBody, idempotencyKey: chatIdemp },
    partnerBoy.token
  );
  assert.equal(sent1Replay.status, 200);
  assert.equal(sent1Replay.json.deduplicated, true);

  // Wait briefly for Realtime Postgres Changes delivery to mitGirl's WebSocket
  for (let i = 0; i < 20 && realtimeSub.receivedInserts.length === 0; i++) {
    await new Promise((r) => setTimeout(r, 150));
  }
  realtimeSub.close();
  assert.equal(realtimeSub.receivedInserts.length, 1);
  assert.equal(realtimeSub.receivedInserts[0].body, secretBody);

  // Preference messageAlerts=false suppressed notification row for mitGirl while delivery still worked
  const notifsWhileOptedOut = await postFn(
    env.apiUrl,
    "notifications-manage",
    { action: "list" },
    mitGirl.token
  );
  assert.equal(
    notifsWhileOptedOut.json.notifications.some((n) => n.kind === "new_message"),
    false
  );

  // Re-enable messageAlerts and send message #2 -> verify notification contains ZERO raw chat text
  await postFn(
    env.apiUrl,
    "notifications-manage",
    {
      action: "update_preferences",
      matchAlerts: true,
      messageAlerts: true,
      dropAlerts: true,
      safetyAlerts: true,
    },
    mitGirl.token
  );

  const uniquePhrase = "SECRET_CAFE_MEETUP_XYZ";
  await postFn(
    env.apiUrl,
    "chat-send",
    { matchId, body: `See you at ${uniquePhrase}`, idempotencyKey: ref("chat_n2") },
    partnerBoy.token
  );

  const notifsAfterOptIn = await postFn(
    env.apiUrl,
    "notifications-manage",
    { action: "list" },
    mitGirl.token
  );
  const msgNotif = notifsAfterOptIn.json.notifications.find((n) => n.kind === "new_message");
  assert.ok(msgNotif, "Message notification should be created when opted in");
  assert.ok(!msgNotif.body.includes(uniquePhrase), "Notification must NEVER leak raw chat text");

  // Unregister push token & mark notifications read
  await postFn(env.apiUrl, "notifications-manage", { action: "mark_read" }, mitGirl.token);
  await postFn(
    env.apiUrl,
    "notifications-manage",
    { action: "unregister_push_token", deviceId: "dev-p4-1" },
    mitGirl.token
  );

  // Outsider cannot read or send into mitGirl <-> partnerBoy match
  const outsiderRead = await postFn(
    env.apiUrl,
    "chat-list",
    { action: "get_messages", matchId },
    abusiveUser.token
  );
  assert.equal(outsiderRead.status, 404);

  // Read messages as mitGirl marks incoming messages read cleanly
  const inboxRes = await postFn(env.apiUrl, "chat-list", { action: "inbox" }, mitGirl.token);
  assert.equal(inboxRes.status, 200);
  assert.equal(inboxRes.json.threads.length, 1);
  assert.equal(inboxRes.json.threads[0].unreadCount, 2);

  const convoRes = await postFn(
    env.apiUrl,
    "chat-list",
    { action: "get_messages", matchId, markRead: true },
    mitGirl.token
  );
  assert.equal(convoRes.status, 200);
  assert.equal(convoRes.json.messages.length, 2);

  // 4. Match mitGirl <-> abusiveUser, test severe chat flag -> automated report escalation, block isolation, permanent ban & 1-time appeal
  await postFn(
    env.apiUrl,
    "like-send",
    {
      action: "like",
      recipientId: abusiveUser.userId,
      targetType: "prompt",
      targetPromptId: "study_spot",
      idempotencyKey: ref("abuse_l1"),
    },
    mitGirl.token
  );
  const abuseMatch = await postFn(
    env.apiUrl,
    "like-send",
    {
      action: "like",
      recipientId: mitGirl.userId,
      targetType: "prompt",
      targetPromptId: "green_flag",
      idempotencyKey: ref("abuse_l2"),
    },
    abusiveUser.token
  );
  const abuseMatchId = abuseMatch.json.matchId;

  // Abusive user attempts scam/extortion messages twice -> flagged cleanly in audit_logs (zero raw body stored)
  const bad1 = await postFn(
    env.apiUrl,
    "chat-send",
    { matchId: abuseMatchId, body: "Send money via UPI right now", idempotencyKey: ref("scam1") },
    abusiveUser.token
  );
  assert.equal(bad1.status, 400);
  const bad2 = await postFn(
    env.apiUrl,
    "chat-send",
    { matchId: abuseMatchId, body: "I will blackmail you with nude leak", idempotencyKey: ref("scam2") },
    abusiveUser.token
  );
  assert.equal(bad2.status, 400);

  // Verify audit_logs contains zero raw message bodies
  const flagAuditRes = await fetch(
    `${env.apiUrl}/rest/v1/audit_logs?actor_id=eq.${abusiveUser.userId}&action=eq.chat_message_flagged&select=metadata`,
    { headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}` } }
  );
  const flagAudits = await flagAuditRes.json();
  assert.equal(flagAudits.length, 2);
  assert.ok(!JSON.stringify(flagAudits).includes("nude leak"));

  // Cross-match idempotency conflict check cleanly returns 409 for same sender across two valid matches
  const girlIdemp = ref("girl_chat_conflict");
  const girlSentOk = await postFn(
    env.apiUrl,
    "chat-send",
    { matchId, body: "Sounds good!", idempotencyKey: girlIdemp },
    mitGirl.token
  );
  assert.equal(girlSentOk.status, 200);

  const idempConflict = await postFn(
    env.apiUrl,
    "chat-send",
    { matchId: abuseMatchId, body: "Hi", idempotencyKey: girlIdemp },
    mitGirl.token
  );
  assert.equal(idempConflict.status, 409);
  assert.equal(idempConflict.json.errorCode, "IDEMPOTENCY_CONFLICT");

  // mitGirl reports abusiveUser for safety_threat + alsoBlock:true -> auto-escalates & suspends via corroborated chat flags!
  const reportRes = await postFn(
    env.apiUrl,
    "safety-report",
    {
      reportedUserId: abusiveUser.userId,
      contextType: "chat",
      matchId: abuseMatchId,
      category: "safety_threat",
      details: "Sent extortion threats in chat.",
      alsoBlock: true,
      idempotencyKey: ref("rep_threat"),
    },
    mitGirl.token
  );
  assert.equal(reportRes.status, 200);
  assert.equal(reportRes.json.priority, 1);
  assert.equal(reportRes.json.autoEscalated, true);
  assert.equal(reportRes.json.blocked, true);

  // Conversation is closed & inaccessible on chat-send and chat-list immediately
  const closedChatSend = await postFn(
    env.apiUrl,
    "chat-send",
    { matchId: abuseMatchId, body: "hello?", idempotencyKey: ref("after_block") },
    abusiveUser.token
  );
  assert.equal(closedChatSend.status, 404);

  // Blocked user cannot see who reported them, DOES see own safety strike & account status='suspended'
  const abusiveSafety = await postFn(
    env.apiUrl,
    "safety-status",
    { action: "summary" },
    abusiveUser.token
  );
  assert.equal(abusiveSafety.status, 200);
  assert.equal(abusiveSafety.json.accountStatus, "suspended");
  assert.equal(abusiveSafety.json.isVerified, false);
  assert.equal(abusiveSafety.json.submittedReports.length, 0);
  assert.equal(abusiveSafety.json.blockedUsers.length, 0);
  assert.equal(abusiveSafety.json.strikes.length, 1);
  const strikeId = abusiveSafety.json.strikes[0].id;

  // Abusive user can submit 1 appeal, and a second appeal is rejected
  const appeal1 = await postFn(
    env.apiUrl,
    "safety-status",
    {
      action: "submit_appeal",
      strikeId,
      appealReason: "I understand guidelines and request manual team review.",
    },
    abusiveUser.token
  );
  assert.equal(appeal1.status, 200);
  assert.equal(appeal1.json.appealStatus, "submitted");

  const appeal2 = await postFn(
    env.apiUrl,
    "safety-status",
    {
      action: "submit_appeal",
      strikeId,
      appealReason: "Trying to submit a duplicate second appeal.",
    },
    abusiveUser.token
  );
  assert.equal(appeal2.status, 400);
  assert.equal(appeal2.json.errorCode, "APPEAL_ALREADY_SUBMITTED");

  // mitGirl's Safety Center shows her filed report + blocked user, and unblock works cleanly without reviving closed match
  const girlSafety = await postFn(env.apiUrl, "safety-status", { action: "summary" }, mitGirl.token);
  assert.equal(girlSafety.status, 200);
  assert.equal(girlSafety.json.submittedReports.length, 1);
  assert.equal(girlSafety.json.blockedUsers.length, 1);

  const unblockRes = await postFn(
    env.apiUrl,
    "safety-block",
    { action: "unblock", targetUserId: abusiveUser.userId },
    mitGirl.token
  );
  assert.equal(unblockRes.status, 200);

  const checkClosedMatch = await postFn(
    env.apiUrl,
    "chat-list",
    { action: "get_messages", matchId: abuseMatchId },
    mitGirl.token
  );
  assert.equal(checkClosedMatch.status, 404);
});
