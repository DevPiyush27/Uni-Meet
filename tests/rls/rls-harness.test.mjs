import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { runSql } from "../../scripts/run-security-gates.mjs";

const GATE_SQL = fs.readFileSync(
  path.join(process.cwd(), "scripts", "verify-security-gates.sql"),
  "utf8"
);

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

test("RLS Policy: authenticated user cannot read or mutate audit_logs or inactive colleges", () => {
  const visibleInactive = runSql(`
    begin;
    set local role authenticated;
    select count(*) from public.colleges where slug = 'example-inactive-campus';
    rollback;
  `).trim();
  assert.equal(visibleInactive, "0");

  assert.throws(
    () =>
      runSql(`
        begin;
        set local role authenticated;
        select count(*) from public.audit_logs;
        rollback;
      `),
    /permission denied/i
  );

  assert.throws(
    () =>
      runSql(`
        begin;
        set local role authenticated;
        insert into public.audit_logs (actor_role, action, target_type)
        values ('authenticated', 'tamper', 'test');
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
    values ('service_role', 'phase0_rls_smoke_test', 'system', '{"ok":true}'::jsonb)
    returning action;
    rollback;
  `).trim();
  assert.equal(inserted, "phase0_rls_smoke_test");
});
