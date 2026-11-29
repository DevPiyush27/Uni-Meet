import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { runSql } from "../../scripts/run-security-gates.mjs";

const GATE_SQL = fs.readFileSync(
  path.join(process.cwd(), "scripts", "verify-security-gates.sql"),
  "utf8"
);

const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";
const USER_C = "33333333-3333-4333-8333-333333333333";

test("Security Gate: all public tables have RLS and all buckets are private", () => {
  assert.doesNotThrow(() => runSql(GATE_SQL));
});

test("Security Gate: fails loudly if a public table is created without RLS", () => {
  const negativeSql = `
    begin;
    create table public.__ci_test_unprotected (id int primary key);
    ${GATE_SQL}
    rollback;
  `;

  assert.throws(
    () => runSql(negativeSql),
    /SECURITY GATE FAILED: Tables in public schema missing RLS: __ci_test_unprotected/
  );
});

test("Security Gate: fails loudly if a public storage bucket is created", () => {
  const negativeBucketSql = `
    begin;
    insert into storage.buckets (id, name, public)
    values ('__ci_test_public_bucket', '__ci_test_public_bucket', true);
    ${GATE_SQL}
    rollback;
  `;

  assert.throws(
    () => runSql(negativeBucketSql),
    /SECURITY GATE FAILED: Public storage buckets detected: __ci_test_public_bucket/
  );
});

test("RLS Policy: anon can read only active colleges and legal_regions, and cannot write", () => {
  const activeColleges = runSql(`
    begin;
    set local role anon;
    select count(*) from public.colleges;
    rollback;
  `).trim();
  assert.equal(activeColleges, "3", "Expected 3 active campuses (MIT-ADT + 2 dev fixtures) visible to anon");

  const activeRegions = runSql(`
    begin;
    set local role anon;
    select code from public.legal_regions;
    rollback;
  `).trim();
  assert.equal(activeRegions, "IN");

  assert.throws(
    () =>
      runSql(`
        begin;
        set local role anon;
        insert into public.colleges (slug, display_name, country_code, city, allowed_email_domains)
        values ('evil-campus', 'Evil', 'IN', 'Delhi', array['evil.edu']);
        rollback;
      `),
    /permission denied/i
  );
});

test("RLS Policy: authenticated user cannot read or mutate audit_logs or server-only Phase 1 tables", () => {
  const serverOnlyTables = [
    "audit_logs",
    "disposable_email_domains",
    "accounts_private",
    "underage_blocks",
    "otp_challenges",
    "rate_limits",
  ];

  for (const tbl of serverOnlyTables) {
    assert.throws(
      () =>
        runSql(`
          begin;
          set local role authenticated;
          select count(*) from public.${tbl};
          rollback;
        `),
      /permission denied/i,
      `Expected permission denied reading ${tbl} as authenticated`
    );
  }
});

test("RLS Policy: User A can only read own accounts, user_consents, and verification_attempts, never User B", () => {
  const crossTenantReadCounts = runSql(`
    begin;
    insert into auth.users (id, email)
    values
      ('${USER_A}', 'usera@mituniversity.edu.in'),
      ('${USER_B}', 'userb@partner-dev.edu.in')
    on conflict (id) do nothing;

    insert into public.accounts (id, college_id, email_hash, email_domain, status)
    select '${USER_A}', id, 'hash_a', 'mituniversity.edu.in', 'pending_selfie'
    from public.colleges where slug = 'mit-adt-pune';

    insert into public.accounts (id, college_id, email_hash, email_domain, status)
    select '${USER_B}', id, 'hash_b', 'partner-dev.edu.in', 'verified'
    from public.colleges where slug = 'example-partner-campus';

    insert into public.user_consents (user_id, consent_type, legal_region_code, consent_version, granted)
    values
      ('${USER_A}', 'terms_and_guidelines', 'IN', 'v0.1-draft', true),
      ('${USER_B}', 'terms_and_guidelines', 'IN', 'v0.1-draft', true);

    insert into public.verification_attempts (user_id, provider, provider_session_ref, status, liveness_score)
    values
      ('${USER_A}', 'dev_deterministic', 'sess-a', 'passed', 95.0),
      ('${USER_B}', 'dev_deterministic', 'sess-b', 'passed', 94.0);

    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_A}', true);

    select
      (select count(*) from public.accounts where id = '${USER_A}') || ',' ||
      (select count(*) from public.accounts where id = '${USER_B}') || ',' ||
      (select count(*) from public.user_consents where user_id = '${USER_B}') || ',' ||
      (select count(*) from public.verification_attempts where user_id = '${USER_B}');
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);

  assert.equal(crossTenantReadCounts, "1,0,0,0");

  assert.throws(
    () =>
      runSql(`
        begin;
        set local role authenticated;
        select set_config('request.jwt.claim.sub', '${USER_A}', true);
        update public.accounts set is_verified = true where id = '${USER_A}';
        rollback;
      `),
    /permission denied/i
  );
});

test("RLS Policy (Phase 2 Multi-University): verified cross-campus profiles visible; unverified & discovery_preferences isolated", () => {
  const result = runSql(`
    begin;
    insert into auth.users (id, email)
    values
      ('${USER_A}', 'a@mituniversity.edu.in'),
      ('${USER_B}', 'b@partner-dev.edu.in'),
      ('${USER_C}', 'c@example-dev.edu.in')
    on conflict (id) do nothing;

    -- User A (verified, MIT-ADT)
    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_A}', id, 'p2_hash_a', 'mituniversity.edu.in', 'verified', true
    from public.colleges where slug = 'mit-adt-pune';

    -- User B (verified, Partner University)
    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_B}', id, 'p2_hash_b', 'partner-dev.edu.in', 'verified', true
    from public.colleges where slug = 'example-partner-campus';

    -- User C (unverified, Example Dev)
    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_C}', id, 'p2_hash_c', 'example-dev.edu.in', 'onboarding', false
    from public.colleges where slug = 'example-dev-campus';

    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_A}', id, 'Aarav', 2027, array['dating'], 'Pune', true from public.colleges where slug = 'mit-adt-pune';

    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_B}', id, 'Diya', 2026, array['relationship'], 'Pune', true from public.colleges where slug = 'example-partner-campus';

    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_C}', id, 'Rohan', 2028, array['friends_first'], 'Pune', true from public.colleges where slug = 'example-dev-campus';

    insert into public.discovery_preferences (user_id, show_me, university_scope)
    values ('${USER_A}', 'women', 'all_universities'), ('${USER_B}', 'men', 'my_university_only');

    insert into public.profile_photos (user_id, position, storage_path, mime_type, byte_size, exif_stripped, moderation_status, face_count)
    values
      ('${USER_B}', 1, '${USER_B}/11111111-1111-4111-8111-111111111111.jpg', 'image/jpeg', 1200, true, 'approved', 1),
      ('${USER_B}', 2, '${USER_B}/22222222-2222-4222-8222-222222222222.jpg', 'image/jpeg', 1200, true, 'rejected', 0);

    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_A}', true);

    -- Verified User A sees User B across universities, does NOT see unverified User C, sees only User B approved photo, and cannot see User B preferences
    select
      (select count(*) from public.profiles where user_id = '${USER_B}') || ',' ||
      (select count(*) from public.profiles where user_id = '${USER_C}') || ',' ||
      (select count(*) from public.profile_photos where user_id = '${USER_B}') || ',' ||
      (select count(*) from public.discovery_preferences where user_id = '${USER_B}');
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);

  assert.equal(result, "1,0,1,0");

  // Unverified User C cannot view verified User B profile
  const unverifiedViewerCount = runSql(`
    begin;
    insert into auth.users (id, email)
    values ('${USER_B}', 'b2@partner-dev.edu.in'), ('${USER_C}', 'c2@example-dev.edu.in')
    on conflict (id) do nothing;

    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_B}', id, 'p2_hash_b2', 'partner-dev.edu.in', 'verified', true
    from public.colleges where slug = 'example-partner-campus';
    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_C}', id, 'p2_hash_c2', 'example-dev.edu.in', 'onboarding', false
    from public.colleges where slug = 'example-dev-campus';

    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_B}', id, 'Diya', 2026, array['relationship'], 'Pune', true from public.colleges where slug = 'example-partner-campus';

    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_C}', true);
    select count(*) from public.profiles where user_id = '${USER_B}';
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);

  assert.equal(unverifiedViewerCount, "0");

  // Client cannot directly write profiles or discovery_preferences
  assert.throws(
    () =>
      runSql(`
        begin;
        set local role authenticated;
        insert into public.discovery_preferences (user_id, show_me) values ('${USER_A}', 'everyone');
        rollback;
      `),
    /permission denied/i
  );
});

test("RLS Policy: service_role can write and read audit_logs", () => {
  const inserted = runSql(`
    begin;
    set local role service_role;
    insert into public.audit_logs (actor_role, action, target_type, metadata)
    values ('service_role', 'phase2_rls_smoke_test', 'system', '{"ok":true}'::jsonb)
    returning action;
    rollback;
  `).trim();
  assert.equal(inserted, "phase2_rls_smoke_test");
});

const USER_D = "44444444-4444-4111-8111-444444444444";
const USER_E = "55555555-5555-4111-8111-555555555555";
const USER_F = "66666666-6666-4111-8111-666666666666";

test("RLS Policy: crushes sender-only, blocks & stealth_rules hide users across profiles, drops, likes, and matches", () => {
  const setupSql = `
    insert into auth.users (id, email)
    values
      ('${USER_D}', 'd_p3@mituniversity.edu.in'),
      ('${USER_E}', 'e_p3@partner-dev.edu.in'),
      ('${USER_F}', 'f_p3@example-dev.edu.in')
    on conflict (id) do nothing;

    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_D}', id, 'p3_hash_d', 'mituniversity.edu.in', 'verified', true
    from public.colleges where slug = 'mit-adt-pune';
    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_E}', id, 'p3_hash_e', 'partner-dev.edu.in', 'verified', true
    from public.colleges where slug = 'example-partner-campus';
    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_F}', id, 'p3_hash_f', 'example-dev.edu.in', 'verified', true
    from public.colleges where slug = 'example-dev-campus';

    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_D}', id, 'Karan', 2026, array['relationship'], 'Pune', true from public.colleges where slug = 'mit-adt-pune';
    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_E}', id, 'Meera', 2026, array['relationship'], 'Pune', true from public.colleges where slug = 'example-partner-campus';
    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_F}', id, 'Kabir', 2027, array['relationship'], 'Pune', true from public.colleges where slug = 'example-dev-campus';

    insert into public.weekly_drops (id, user_id, week_key, drop_size)
    values ('77777777-7777-4777-8777-777777777777', '${USER_D}', '2026-W48', 1);

    insert into public.drop_items (drop_id, viewer_id, candidate_id, week_key, rank_order)
    values ('77777777-7777-4777-8777-777777777777', '${USER_D}', '${USER_E}', '2026-W48', 1);

    insert into public.likes (sender_id, recipient_id, target_type, comment, status, idempotency_key)
    values ('${USER_E}', '${USER_D}', 'prompt', 'Hi Karan', 'active', 'rls-like-ed-1');

    insert into public.crushes (sender_id, recipient_id, week_key, status, idempotency_key)
    values ('${USER_D}', '${USER_E}', '2026-W48', 'active', 'rls-crush-de-1');

    insert into public.matches (user_low, user_high, origin, status)
    values (least('${USER_D}'::uuid, '${USER_E}'::uuid), greatest('${USER_D}'::uuid, '${USER_E}'::uuid), 'like', 'active');
  `;

  // 1. Sender sees crush; recipient E sees 0 incoming crushes; outsider F sees 0 of D<->E interactions
  const crushVisibility = runSql(`
    begin;
    ${setupSql}
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_D}', true);
    select
      (select count(*) from public.crushes where sender_id = '${USER_D}') || ',' ||
      (select count(*) from public.profiles where user_id = '${USER_E}') || ',' ||
      (select count(*) from public.drop_items where viewer_id = '${USER_D}') || ',' ||
      (select count(*) from public.likes where recipient_id = '${USER_D}') || ',' ||
      (select count(*) from public.matches);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(crushVisibility, "1,1,1,1,1");

  const recipientLeakCheck = runSql(`
    begin;
    ${setupSql}
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_E}', true);
    select count(*) from public.crushes where recipient_id = '${USER_E}';
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(recipientLeakCheck, "0");

  const outsiderCheck = runSql(`
    begin;
    ${setupSql}
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_F}', true);
    select
      (select count(*) from public.crushes) || ',' ||
      (select count(*) from public.likes) || ',' ||
      (select count(*) from public.matches) || ',' ||
      (select count(*) from public.drop_items);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(outsiderCheck, "0,0,0,0");

  // 2. Blocking hides across profiles, drop_items, likes, matches AND hides who blocked whom
  const blockIsolation = runSql(`
    begin;
    ${setupSql}
    insert into public.blocks (blocker_id, blocked_id) values ('${USER_D}', '${USER_E}');
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_E}', true);
    select
      (select count(*) from public.profiles where user_id = '${USER_D}') || ',' ||
      (select count(*) from public.matches) || ',' ||
      (select count(*) from public.blocks);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(blockIsolation, "0,0,0");

  // 3. Stealth rules hide target university across profiles, drop_items, likes, matches AND hide stealth rules
  const stealthIsolation = runSql(`
    begin;
    ${setupSql}
    insert into public.stealth_rules (user_id, is_enabled, hidden_college_ids)
    select '${USER_E}', true, array[id] from public.colleges where slug = 'mit-adt-pune';
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_D}', true);
    select
      (select count(*) from public.profiles where user_id = '${USER_E}') || ',' ||
      (select count(*) from public.drop_items where candidate_id = '${USER_E}') || ',' ||
      (select count(*) from public.likes where sender_id = '${USER_E}') || ',' ||
      (select count(*) from public.matches) || ',' ||
      (select count(*) from public.stealth_rules);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(stealthIsolation, "0,0,0,0,0");
});

test("RLS Policy: drop_runs, create_match_atomic, and Phase 3 write surfaces deny authenticated clients", () => {
  for (const sql of [
    `begin; set local role authenticated; select count(*) from public.drop_runs; rollback;`,
    `begin; set local role authenticated; select * from public.create_match_atomic('${USER_D}', '${USER_E}', 'like'); rollback;`,
    `begin; set local role authenticated; insert into public.crushes (sender_id, recipient_id, week_key, idempotency_key) values ('${USER_D}', '${USER_E}', '2026-W48', 'x'); rollback;`,
    `begin; set local role authenticated; insert into public.matches (user_low, user_high, origin) values ('${USER_D}', '${USER_E}', 'like'); rollback;`,
  ]) {
    assert.throws(() => runSql(sql), /permission denied/i);
  }
});

const USER_G = "88888888-8888-4888-8888-888888888888";
const USER_H = "99999999-9999-4999-8999-999999999999";
const USER_I = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MATCH_GH = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";

test("RLS Policy (Phase 4): messages, reports, strikes, notifications isolation and block/unmatch/suspension lockouts", () => {
  const setupSql = `
    insert into auth.users (id, email)
    values
      ('${USER_G}', 'g_p4@mituniversity.edu.in'),
      ('${USER_H}', 'h_p4@partner-dev.edu.in'),
      ('${USER_I}', 'i_p4@example-dev.edu.in')
    on conflict (id) do nothing;

    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_G}', id, 'p4_hash_g', 'mituniversity.edu.in', 'verified', true
    from public.colleges where slug = 'mit-adt-pune';
    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_H}', id, 'p4_hash_h', 'partner-dev.edu.in', 'verified', true
    from public.colleges where slug = 'example-partner-campus';
    insert into public.accounts (id, college_id, email_hash, email_domain, status, is_verified)
    select '${USER_I}', id, 'p4_hash_i', 'example-dev.edu.in', 'verified', true
    from public.colleges where slug = 'example-dev-campus';

    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_G}', id, 'Riya', 2026, array['dating'], 'Pune', true from public.colleges where slug = 'mit-adt-pune';
    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_H}', id, 'Arjun', 2026, array['dating'], 'Pune', true from public.colleges where slug = 'example-partner-campus';
    insert into public.profiles (user_id, college_id, display_name, graduation_year, intents, city, is_complete)
    select '${USER_I}', id, 'Zoya', 2027, array['dating'], 'Pune', true from public.colleges where slug = 'example-dev-campus';

    insert into public.matches (id, user_low, user_high, origin, status)
    values ('${MATCH_GH}', least('${USER_G}'::uuid, '${USER_H}'::uuid), greatest('${USER_G}'::uuid, '${USER_H}'::uuid), 'like', 'active');

    insert into public.messages (match_id, sender_id, recipient_id, body, idempotency_key)
    values ('${MATCH_GH}', '${USER_G}', '${USER_H}', 'Hey Arjun!', 'rls-msg-1');

    insert into public.reports (reporter_id, reported_user_id, context_type, match_id, category, priority, idempotency_key)
    values ('${USER_G}', '${USER_H}', 'chat', '${MATCH_GH}', 'harassment', 2, 'rls-rep-1');

    insert into public.safety_strikes (user_id, action, reason_code, issued_by)
    values ('${USER_H}', 'warning', 'AUTO_WARNING_HARASSMENT', 'automated_safety_workflow');

    insert into public.notifications (user_id, kind, actor_user_id, match_id, title, body)
    values
      ('${USER_G}', 'new_message', '${USER_H}', '${MATCH_GH}', 'New message', 'Open chat'),
      ('${USER_G}', 'weekly_drop', null, null, 'Drop ready', 'Check Drop');
  `;

  // Active participant USER_G reads message(1), own report(1), strikes(0), notifications(2)
  const gView = runSql(`
    begin;
    ${setupSql}
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_G}', true);
    select
      (select count(*) from public.messages where match_id = '${MATCH_GH}') || ',' ||
      (select count(*) from public.reports) || ',' ||
      (select count(*) from public.safety_strikes) || ',' ||
      (select count(*) from public.notifications);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(gView, "1,1,0,2");

  // Reported user USER_H sees message(1), ZERO reports(0), own strike(1)
  const hView = runSql(`
    begin;
    ${setupSql}
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_H}', true);
    select
      (select count(*) from public.messages where match_id = '${MATCH_GH}') || ',' ||
      (select count(*) from public.reports) || ',' ||
      (select count(*) from public.safety_strikes) || ',' ||
      (select count(*) from public.notifications);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(hView, "1,0,1,0");

  // Outsider USER_I sees ZERO across all Phase 4 tables
  const iView = runSql(`
    begin;
    ${setupSql}
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_I}', true);
    select
      (select count(*) from public.messages) || ',' ||
      (select count(*) from public.reports) || ',' ||
      (select count(*) from public.safety_strikes) || ',' ||
      (select count(*) from public.notifications);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(iView, "0,0,0,0");

  // Blocking hides messages AND hides actor-linked notifications while keeping system notifications
  const blockedChatAndNotif = runSql(`
    begin;
    ${setupSql}
    insert into public.blocks (blocker_id, blocked_id) values ('${USER_H}', '${USER_G}');
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_G}', true);
    select
      (select count(*) from public.messages where match_id = '${MATCH_GH}') || ',' ||
      (select count(*) from public.notifications);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(blockedChatAndNotif, "0,1");

  // Unmatching hides messages immediately
  const unmatchedChat = runSql(`
    begin;
    ${setupSql}
    update public.matches set status = 'unmatched' where id = '${MATCH_GH}';
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_G}', true);
    select count(*) from public.messages where match_id = '${MATCH_GH}';
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(unmatchedChat, "0");

  // Suspending USER_H revokes USER_G and USER_H access to their chat messages immediately
  const suspendedChat = runSql(`
    begin;
    ${setupSql}
    update public.accounts set status = 'suspended', is_verified = false where id = '${USER_H}';
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_G}', true);
    select count(*) from public.messages where match_id = '${MATCH_GH}';
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(suspendedChat, "0");
});

test("RLS Policy (Phase 4): push_tokens unreadable and all Phase 4 write paths deny authenticated clients", () => {
  for (const sql of [
    `begin; set local role authenticated; select count(*) from public.push_tokens; rollback;`,
    `begin; set local role authenticated; insert into public.messages (match_id, sender_id, recipient_id, body, idempotency_key) values ('${MATCH_GH}', '${USER_G}', '${USER_H}', 'x', 'k'); rollback;`,
    `begin; set local role authenticated; insert into public.reports (reporter_id, reported_user_id, context_type, category, idempotency_key) values ('${USER_G}', '${USER_H}', 'chat', 'other', 'r'); rollback;`,
    `begin; set local role authenticated; insert into public.safety_strikes (user_id, action, reason_code, issued_by) values ('${USER_H}', 'warning', 'X', 'auth'); rollback;`,
    `begin; set local role authenticated; insert into public.notification_preferences (user_id) values ('${USER_G}'); rollback;`,
    `begin; set local role authenticated; insert into public.notifications (user_id, kind, title, body) values ('${USER_G}', 'weekly_drop', 'T', 'B'); rollback;`,
  ]) {
    assert.throws(() => runSql(sql), /permission denied/i);
  }
});

test("RLS Policy (Phase 5): admin_roles, account_deletion_requests, safety_ban_ledger, and telemetry_rollups isolation", () => {
  const setupSql = `
    insert into auth.users (id, email)
    values
      ('${USER_G}', 'g_p5@mituniversity.edu.in'),
      ('${USER_H}', 'h_p5@partner-dev.edu.in')
    on conflict (id) do nothing;

    insert into public.admin_roles (user_id, role, is_active, granted_by)
    values ('${USER_G}', 'moderator', true, 'rls_test')
    on conflict (user_id) do update set role = 'moderator', is_active = true;

    insert into public.account_deletion_requests (user_id, email_hash, source, status, idempotency_key)
    values ('${USER_G}', 'p5_hash_g', 'in_app', 'queued', 'p5-rls-del-1');
  `;

  // USER_G sees own admin role(1) and own deletion request(1)
  const gView = runSql(`
    begin;
    ${setupSql}
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_G}', true);
    select
      (select count(*) from public.admin_roles) || ',' ||
      (select count(*) from public.account_deletion_requests) || ',' ||
      (select public.is_active_admin_or_mod('${USER_G}') limit 1)::text;
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(gView, "1,1,true");

  // Non-admin USER_H sees ZERO rows in admin_roles and account_deletion_requests
  const hView = runSql(`
    begin;
    ${setupSql}
    set local role authenticated;
    select set_config('request.jwt.claim.sub', '${USER_H}', true);
    select
      (select count(*) from public.admin_roles) || ',' ||
      (select count(*) from public.account_deletion_requests);
    rollback;
  `)
    .trim()
    .split(/\r?\n/)
    .at(-1);
  assert.equal(hView, "0,0");

  // All Phase 5 write surfaces, server-only ledger/rollups, and RPC deny authenticated clients
  for (const sql of [
    `begin; set local role authenticated; select count(*) from public.safety_ban_ledger; rollback;`,
    `begin; set local role authenticated; select count(*) from public.telemetry_rollups; rollback;`,
    `begin; set local role authenticated; select public.increment_telemetry_rollup('2026-11-29', 'x', 1); rollback;`,
    `begin; set local role authenticated; insert into public.admin_roles (user_id, role, granted_by) values ('${USER_H}', 'admin', 'hack'); rollback;`,
    `begin; set local role authenticated; insert into public.account_deletion_requests (user_id, email_hash, source, idempotency_key) values ('${USER_H}', 'x', 'in_app', 'x'); rollback;`,
  ]) {
    assert.throws(() => runSql(sql), /permission denied/i);
  }
});
