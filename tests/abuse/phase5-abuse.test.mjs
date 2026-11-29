import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { evaluateAdminMfaAndRole } from "../../supabase/functions/_shared/admin-policy.ts";

test("Phase 5 Admin Auth & 2FA Gate: rejects missing role, insufficient role, aal1, and unverified MFA", () => {
  assert.equal(
    evaluateAdminMfaAndRole({
      roleRow: null,
      requiredRole: "moderator",
      jwtAal: "aal2",
      hasVerifiedMfaFactor: true,
    }).errorCode,
    "FORBIDDEN_ROLE"
  );

  assert.equal(
    evaluateAdminMfaAndRole({
      roleRow: { role: "moderator", is_active: false },
      requiredRole: "moderator",
      jwtAal: "aal2",
      hasVerifiedMfaFactor: true,
    }).errorCode,
    "FORBIDDEN_ROLE"
  );

  assert.equal(
    evaluateAdminMfaAndRole({
      roleRow: { role: "moderator", is_active: true },
      requiredRole: "admin",
      jwtAal: "aal2",
      hasVerifiedMfaFactor: true,
    }).errorCode,
    "FORBIDDEN_ROLE"
  );

  assert.equal(
    evaluateAdminMfaAndRole({
      roleRow: { role: "admin", is_active: true },
      requiredRole: "moderator",
      jwtAal: "aal1",
      hasVerifiedMfaFactor: true,
    }).errorCode,
    "MFA_REQUIRED"
  );

  assert.equal(
    evaluateAdminMfaAndRole({
      roleRow: { role: "admin", is_active: true },
      requiredRole: "moderator",
      jwtAal: "aal2",
      hasVerifiedMfaFactor: false,
    }).errorCode,
    "MFA_REQUIRED"
  );

  const okMod = evaluateAdminMfaAndRole({
    roleRow: { role: "moderator", is_active: true },
    requiredRole: "moderator",
    jwtAal: "aal2",
    hasVerifiedMfaFactor: true,
  });
  assert.equal(okMod.ok, true);
  assert.equal(okMod.role, "moderator");
});

test("Phase 5 Launch Readiness Guardrails: VERIFY-LEGAL stays explicit and .env.example stays clean", () => {
  const seedSql = fs.readFileSync(path.join(process.cwd(), "supabase", "seed.sql"), "utf8");
  assert.match(seedSql, /VERIFY-LEGAL/);

  const envExample = fs.readFileSync(path.join(process.cwd(), ".env.example"), "utf8");
  const publicEnvLines = envExample
    .split(/\r?\n/)
    .filter((line) => line.trim().startsWith("EXPO_PUBLIC_"));
  for (const line of publicEnvLines) {
    assert.equal(/(SERVICE_ROLE|SECRET|PRIVATE_KEY|DB_PASSWORD|SMTP_PASS)/.test(line), false);
  }
  assert.equal(envExample.includes("replace-with-local-or-dev-anon-key"), true);

  const launchRunbook = fs.readFileSync(
    path.join(process.cwd(), "docs", "runbooks", "launch-readiness.md"),
    "utf8"
  );
  assert.match(launchRunbook, /VERIFY-LEGAL/);
  assert.match(launchRunbook, /ap-south-1/);
});
