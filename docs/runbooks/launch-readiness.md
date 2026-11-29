# Phase 5 Launch Readiness & Pre-Beta Runbook

> **Status:** Closed Beta Ready (Pending Founder `VERIFY-LEGAL` Inputs & Production Provisioning)
> **Primary Region:** Mumbai (`ap-south-1`) for `staging` and `prod` (strictly isolated from `dev`)

## 1. Pre-Beta Launch Gates Checklist

### Automated Security & CI Gates (Verified in Repo)
- [x] Forward-only schema migrations (`20261127000001` through `20261129000004`).
- [x] Row-Level Security (`RLS`) enabled + forced on every `public` table, zero permissive `USING (true)` policies, hardened `SECURITY DEFINER` search paths (`npm run check:rls` + `npm run test:rls`).
- [x] Zero public storage buckets (`profile-photos` is strictly `public = false`, served via short-lived 60s–120s authorized signed URLs).
- [x] Zero secrets in git history or client `EXPO_PUBLIC_*` bundles (`npm run check:secrets` via Gitleaks + `assertNoForbiddenPublicKeys`).
- [x] Real-time chat RLS + moderation + automated Trust & Safety workflow + 2FA (`aal2`) enforced across admin moderation endpoints (`admin-console`).
- [x] Full in-app (`account-privacy`) **and** public web account deletion portal (`account-delete-web` + `apps/admin`) implemented with storage cleanup, auth deletion, and mandatory `safety_ban_ledger` hash retention.

### Founder & Infrastructure Actions Required Before Opening to Real Students
1. **Update `VERIFY-LEGAL` placeholders before real student beta:**
   - Update `supabase/seed.sql` and `config/legal-regions.json` (`legal_regions.grievance_contact` entity name, named Grievance Officer, real grievance email, DPDP retention window, and `consent_text_version`).
   - Confirm India DPDP Act 2023 / DPDP Rules 2025 (~72h breach notice), CERT-In 6h incident rules, and IT Rules 2021 grievance SLAs with Indian legal counsel.
   - Keep persistent biometric face templates **OFF** unless explicit separate consent + legal review is signed off.
2. **Provision Isolated `staging` & `prod` Projects in Mumbai (`ap-south-1`):**
   - Create separate Supabase Pro projects for `staging` and `prod` (avoid free tier auto-pause).
   - Enable automated daily PITR/backups on `prod` and execute one staged restore drill before onboarding beta cohort.
3. **Configure Custom SMTP, Live Verification & Push Credentials:**
   - Configure custom SMTP provider (`EMAIL_API_URL`, `EMAIL_API_KEY`, `EMAIL_FROM`) for college OTP and deletion confirmation emails.
   - Bind production `OTP_HMAC_SECRET` (rotate independently per env) and KYC/NSFW moderation vendor keys with vendor data-retention opt-out enabled.
   - Set Sentry DSN (`EXPO_PUBLIC_SENTRY_DSN`), PostHog allowlisted host/key, and FCM V1 / APNs credentials via EAS before shipping `preview` / `production` builds (`ENABLE_REMOTE_PUSH=true`).
4. **Store Review & Admin 2FA Setup:**
   - Seed initial `admin_roles` rows via SQL / service role for founding moderators and require TOTP enrollment (`aal2`) before accessing `/moderation`.
   - Host `apps/admin` deletion portal on HTTPS and submit its public URL inside Google Play Data Safety & App Store Connect metadata.

## 2. Backup, Restore & Incident Rehearsal Procedure

1. Trigger manual logical snapshot verification in `staging` (`pg_dump` / Supabase backup restore).
2. Confirm `verify-security-gates.sql` (`npm run check:rls`) passes against restored schema.
3. Rehearse `F-22` deletion (`account-delete-web`) + `admin-console` emergency `permanent_ban` suspension end-to-end on `staging`.
4. Confirm Cloud billing alerts are active at 50%, 80%, and 100% thresholds across Supabase, SMTP, AWS/KYC vendor, and EAS.
