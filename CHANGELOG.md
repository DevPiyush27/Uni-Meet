# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased] - Phase 5 Admin Moderation, Account Deletion (F-22), Observability & Launch Readiness

### Added
- Phase 5 Postgres schema (`20261129000004_phase5_admin_deletion_observability.sql`): `admin_roles`, `is_active_admin_or_mod`, server-only `safety_ban_ledger`, `account_deletion_requests`, and aggregate zero-PII `telemetry_rollups` + `increment_telemetry_rollup`.
- Shared server modules (`_shared/admin-auth.ts`, `_shared/account-deletion.ts`, plus generalized `sendTransactionalEmail` in `_shared/server.ts`) enforcing TOTP 2FA (`aal2`) for all moderator/admin endpoints and transactional erasure of DB records, private storage objects, and Auth identity while keeping hashed permanent-ban prevention.
- Phase 5 Edge Functions: `admin-console` (2FA-gated priority report queue, blurred-by-default media with audited 60s unblur, appeal resolution, immutable audit log viewer, and observability metrics), `account-privacy` (in-app DPDP consent review, data export, and hard deletion), and `account-delete-web` (Google Play two-step OTP web deletion flow).
- Ban-ledger signup guard and daily rollup tracking inside `auth-request-otp` and `auth-verify-otp`.
- `@uni-meet/admin` workspace upgraded into a strict TypeScript portal & HTTP server (`/`, `/moderation`, `/healthz`) with CSP headers, XSS escaping, blurred-by-default media rendering, and unit tests.
- Mobile Privacy & Data screen (`apps/mobile/src/app/privacy/index.tsx`), `privacy-api.ts`, and strict allowlisted privacy-safe telemetry helper (`trackAnalyticsEvent` / `buildScrubbedAnalyticsPayload` in `monitoring.ts`).
- Launch readiness runbook (`docs/runbooks/launch-readiness.md`), updated cost guardrails (`docs/architecture/cost-ledger.md`), and Phase 5 RLS, unit/policy, and live MFA/deletion E2E tests.

## [Unreleased] - Phase 4 Chat, Safety Workflows & Notifications

### Added
- Phase 4 Postgres migration (`20261129000003_phase4_chat_safety_notifications.sql`): `messages` (active-match + `can_interact` RLS), reporter-only `reports`, owner-visible `safety_strikes` (with 1-time appeal workflow), `notification_preferences`, server-only `push_tokens`, actor-visibility-gated `notifications`, and `supabase_realtime` publication wiring.
- Extended text moderation (`moderateChatMessage`), pure automated safety policy engine (`safety-policy.ts`), and privacy-safe notification dispatcher (`notifications.ts`) wired into `like-send`, `crush-submit`, `drop-generate`, `chat-send`, and `safety-report`.
- Phase 4 Edge Functions: `chat-send`, `chat-list` (`inbox`, `get_messages`, `mark_read`), `safety-block`, `safety-report`, `safety-status` (strikes, 1-time appeals, blocked list), and `notifications-manage`.
- Mobile Phase 4 UI (`apps/mobile`): `expo-notifications` SDK 58 setup + deep-link observer, real-time match chat screen (`chat/[matchId]`), reusable `@expo/ui` `BottomSheet` safety control (`report-block-sheet.tsx`) wired on Drop/Matches/Chat, Safety Center (`safety/index`), and Notifications inbox/preferences (`notifications/index`).
- Phase 4 RLS tests (`rls-harness.test.mjs`), moderation/safety policy unit tests (`phase4-abuse.test.mjs`), and live WebSocket Realtime + Edge Function E2E suite (`phase4-e2e.test.mjs`).

## [Unreleased] - Phase 3 Discovery, Matching & Secret Crush

### Added
- Phase 3 Postgres schema (`20261129000002_phase3_discovery_matching.sql`): `blocks`, `stealth_rules`, hardened `can_interact(uuid, uuid)`, `weekly_drops`, `drop_items`, `drop_runs`, `likes`, sender-only `crushes` RLS, `matches`, and service-role-only `create_match_atomic`.
- Shared discovery helpers (`text-moderation.ts`, `drop-scoring.ts`, `interaction-guard.ts`, `profile-card.ts`) with zero attractiveness/Elo score, IDF interest overlap, bidirectional university/city scopes, and `F-12` / `F-16` P1 visibility hooks.
- Phase 3 Edge Functions: `drop-generate`, `drop-view`, `like-send`, `crush-submit` (multi-university, leak-proof non-mutual crushes, weekly cap of 3), and `match-list`.
- Updated `profile-view` and `profile-photo-url` with centralized `blocks` and `stealth_rules` enforcement.
- Mobile discovery client and screens: Weekly Drop (`drop/index`), Secret Crushes (`crushes/index`), Matches (`matches/index`), and navigation links from `onboarding/verified`.
- Phase 3 RLS isolation, abuse/scoring unit tests, and live Docker E2E test suite (`tests/rls/rls-harness.test.mjs`, `tests/abuse/phase3-abuse.test.mjs`, `tests/integration/phase3-e2e.test.mjs`).

## [Unreleased] - Phase 2 Profiles & Media

### Added
- Phase 2 database schema (`supabase/migrations/20261129000001_phase2_profiles_media.sql`): `interests`, `prompts`, `languages`, `profiles`, owner-only `discovery_preferences` (`show_me`, `university_scope`, `city_scope`), `profile_interests`, `profile_prompts`, `profile_photos`, and private storage bucket `profile-photos` (`public = false`).
- Multi-university RLS policies enabling verified students to discover and view verified complete profiles across all active universities (zero `college_id` silos), while segregating `show_me` in `discovery_preferences`.
- Server-side Edge Functions (`profile-photo-upload`, `profile-photo-url`, `profile-upsert`, `profile-view`) and `_shared` helpers (`image-sanitizer.ts`, `media-moderation.ts`, `profile-policy.ts`) performing binary EXIF/XMP/comment stripping, upload NSFW & face-count checks, coarse-location validation, 120s signed photo URLs, and verified-badge revocation when primary photo #1 changes.
- Mobile Profile Builder (`apps/mobile/src/app/onboarding/profile.tsx`) and Profile Preview (`apps/mobile/src/app/onboarding/profile-preview.tsx`) with verified university badge, `All Universities` (default) vs. `My University Only` filter, and shared `edge-client.ts`.
- Phase 2 RLS cross-campus tests (`tests/rls/rls-harness.test.mjs`), media/EXIF abuse tests (`tests/abuse/phase2-abuse.test.mjs`), and live storage/signed-URL E2E tests (`tests/integration/phase2-e2e.test.mjs`).

## [0.2.0-phase1] - Phase 1 Identity & Verification

### Added
- Phase 1 database schema (`supabase/migrations/20261127000002_phase1_identity_verification.sql`): `disposable_email_domains`, `accounts`, `accounts_private`, `underage_blocks`, `user_consents`, `otp_challenges`, `rate_limits`, and `verification_attempts` with strict default-deny/own-row RLS.
- Server-side Edge Functions (`auth-request-otp`, `auth-verify-otp`, `onboarding-age-and-consent`, `verification-liveness`) enforcing campus domain allowlists, disposable-domain blocking, 6-digit OTP expiry (10m) & max 5 attempts with exponential backoff, hard <18 deletion + minimal hash blocking, unbundled DPDP consents, and ephemeral liveness/age-sanity checks (max 3 attempts/24h).
- Phase 1 Liveness Technical Spike (`docs/architecture/liveness-spike.md`) and configuration files (`config/profile-options.json`, `config/disposable-domains.json`).
- Mobile onboarding flow (`apps/mobile/src/app/onboarding/*`) for campus email OTP, 18+ DOB gate, unbundled DPDP consents, live selfie verification, and verified status screen.
- Extended RLS tests (`tests/rls/rls-harness.test.mjs`), abuse-case unit suite (`tests/abuse/phase1-abuse.test.mjs`), and live local Edge Function E2E suite (`tests/integration/phase1-e2e.test.mjs`).

### Scope Notes
- Per founder direction: closed beta launches college-email OTP only (`F-03` manual ID fallback and `F-16` Stealth mode deferred to P1); biometric template ban-evasion detection remains OFF.
- Multi-university architecture confirmed: **MIT-ADT University, Pune** is the first launch campus, with cross-campus discovery enabled by default (`All Universities` default vs. `My University Only` + city/distance filters in Phase 2/3) and verified university badges displayed on profiles.
- CI fix: added `pull-requests: read` and `issues: read` permissions to the Gitleaks `secret-scan` job in `.github/workflows/ci.yml`.

## [0.1.0-phase0] - Phase 0 Foundation

### Added
- Monorepo layout (`apps/mobile`, `apps/admin`, `packages/shared`, `config/`, `supabase/`, `scripts/`, `tests/rls/`, `docs/`).
- Expo SDK 58 mobile scaffold linked with EAS project configuration, design tokens, secure storage adapter, and PII-scrubbed error monitoring wrapper.
- Phase 0 Supabase baseline migration (`legal_regions`, `colleges`, `audit_logs`) with strict RLS, revoked write grants, and dev-only non-PII seed data.
- Automated SQL security gate (`scripts/verify-security-gates.sql`) and Node RLS test harness (`tests/rls/rls-harness.test.mjs`) verifying CI fails if any table lacks RLS or any bucket is public.
- GitHub Actions CI workflow (secret scan via Gitleaks, dependency audit, typecheck, lint, unit tests, and Supabase RLS gates).
- Compliance documentation (`docs/compliance/security-and-privacy.md`), cost ledger (`docs/architecture/cost-ledger.md`), and environment runbook (`docs/runbooks/phase0-environments.md`).
