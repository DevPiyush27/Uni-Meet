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
  assert.equal(activeColleges, "1", "Expected only the 1 active example campus visible to anon");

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
      ('${USER_A}', 'usera@example-dev.edu.in'),
      ('${USER_B}', 'userb@example-dev.edu.in')
    on conflict (id) do nothing;

    insert into public.accounts (id, college_id, email_hash, email_domain, status)
    select '${USER_A}', id, 'hash_a', 'example-dev.edu.in', 'pending_selfie'
    from public.colleges where slug = 'example-dev-campus';

    insert into public.accounts (id, college_id, email_hash, email_domain, status)
    select '${USER_B}', id, 'hash_b', 'example-dev.edu.in', 'verified'
    from public.colleges where slug = 'example-dev-campus';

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

  // User A cannot directly mutate own account verification state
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

test("RLS Policy: service_role can write and read audit_logs", () => {
  const inserted = runSql(`
    begin;
    set local role service_role;
    insert into public.audit_logs (actor_role, action, target_type, metadata)
    values ('service_role', 'phase1_rls_smoke_test', 'system', '{"ok":true}'::jsonb)
    returning action;
    rollback;
  `).trim();
  assert.equal(inserted, "phase1_rls_smoke_test");
});
