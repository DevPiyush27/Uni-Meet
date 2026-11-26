import assert from "node:assert/strict";
import test from "node:test";
import {
  assertNoForbiddenPublicKeys,
  PublicMobileEnvSchema,
  scrubPiiString,
  scrubTelemetryData,
} from "../dist/index.js";

test("scrubPiiString redacts emails, phone numbers, and JWTs", () => {
  const syntheticJwt = ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", "eyJzdWIiOiIxMjM0In0", "signature123"].join(".");
  const input = `User test.student@college.edu.in (+91 9876543210) failed with token ${syntheticJwt}`;
  const result = scrubPiiString(input);

  assert.equal(result.includes("test.student@college.edu.in"), false);
  assert.equal(result.includes("9876543210"), false);
  assert.equal(result.includes("eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"), false);
  assert.match(result, /\[REDACTED_EMAIL\]/);
  assert.match(result, /\[REDACTED_JWT\]/);
});

test("scrubTelemetryData redacts sensitive field names recursively", () => {
  const scrubbed = scrubTelemetryData({
    screen: "Home",
    extra: {
      email: "a@b.edu",
      messageBody: "secret chat text",
      safeCount: 5,
    },
  });

  assert.deepEqual(scrubbed, {
    screen: "Home",
    extra: {
      email: "[REDACTED_FIELD]",
      messageBody: "[REDACTED_FIELD]",
      safeCount: 5,
    },
  });
});

test("assertNoForbiddenPublicKeys blocks secret-like EXPO_PUBLIC_ env names", () => {
  assert.doesNotThrow(() =>
    assertNoForbiddenPublicKeys({
      EXPO_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      EXPO_PUBLIC_SUPABASE_ANON_KEY: "public-anon-key-placeholder",
      SUPABASE_SERVICE_ROLE_KEY: "server-only-key",
    })
  );

  assert.throws(
    () =>
      assertNoForbiddenPublicKeys({
        EXPO_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "bad",
      }),
    /Forbidden secret-like EXPO_PUBLIC_ env key/
  );
});

test("PublicMobileEnvSchema validates valid dev env", () => {
  const parsed = PublicMobileEnvSchema.parse({
    EXPO_PUBLIC_ENV: "dev",
    EXPO_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
    EXPO_PUBLIC_SUPABASE_ANON_KEY: "local-anon-key-12345",
  });
  assert.equal(parsed.EXPO_PUBLIC_ENV, "dev");
});
