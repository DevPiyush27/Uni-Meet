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
