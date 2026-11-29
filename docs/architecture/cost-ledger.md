# Cost Ledger & Budget Guardrails

> **Target Guardrail:** Near `USD 0` pre-beta; roughly `₹3,000–₹10,000/month` at 1k–10k active users (re-check live provider pricing quarterly).
> **Note:** Figures below use the brief's baseline estimates (`v0.1`) and must be verified with live vendor quotes before enabling any paid service in `staging`/`prod`.

## Quarterly Check Record

- **Last checked:** `2026-11-29` (Phase 5 Launch Readiness update — live vendor quotes to be confirmed prior to external beta)
- **Next re-check due:** `2027-02-28`

## Phase 1–5 Cumulative Rate-Limit & Cost Guardrails

- **Abuse & cost-explosion caps in production Edge Functions:**
  - `auth-request-otp`: max `10/10m` per IP, `5/10m` per device, `3/10m` per email hash.
  - `verification-liveness`: max `3` live attempts per `24h` per user.
  - `profile-photo-upload`: `5 MiB` hard cap per file (`jpeg`/`png`/`webp` only).
  - `like-send`: max `60/hour`; `crush-submit`: max `3/week` (`10` add requests/hour).
  - `chat-send`: max `30/minute` per user; max `2000` characters per message.
  - `safety-report`: max `10/hour`; `account-privacy`: max `10` exports/hour, `3` deletion calls/hour; `account-delete-web`: max `10/10m` per IP, `3/10m` per email.
  - `admin-console`: paginated `<= 20` items/request, explicit `60s` signed URLs on demand (`blurByDefault: true`), zero bulk export.
  - **Observability:** `telemetry_rollups` stores single aggregate counter rows (`metric_date`, `metric_key`) with strict PostHog event allowlists to avoid unbounded event volume charges.

## Estimated Monthly Spend by Active Users

- **Supabase (Mumbai `ap-south-1`):**
  - **Pre-beta / local (`dev`):** `USD 0` (local Docker via `supabase start` + optional Free dev project).
  - **1k active users:** Pro plan baseline (`~USD 25/mo` per active beta/prod project; brief baseline).
  - **10k active users:** Pro plan + modest DB/egress/MAU overages (verify current MAU & egress tiers before launch).
  - **100k active users:** Pro + scaling compute/egress/realtime usage (evaluate pooled connections & caching).
- **Custom SMTP (OTP delivery):**
  - **1k users:** Free tier (`USD 0`).
  - **10k users:** Low single-digit USD/mo.
  - **100k users:** ~Tens of USD/mo depending on OTP retries and re-verification volume.
- **Face Liveness + Comparison + NSFW Upload Moderation (pay-per-use):**
  - **1k users:** Driven by signups/uploads (brief baseline `~USD 0.015` liveness + `~USD 0.001` face compare per attempt, max 3 tries/24h); low single-digit USD/mo after initial cohort.
  - **10k / 100k users:** Scales linearly with new onboarding + re-verification + upload volume; enforce strict rate limits and size caps.
- **Expo EAS, Cloudflare DNS/WAF, Sentry, PostHog, FCM:**
  - **1k–10k users:** Free/developer tiers cover early quotas with PII-scrubbed/allowlisted event caps.
  - **100k users:** Upgrade only when free quotas are exceeded, keeping event allowlists tight.

## Required Cloud Billing Alerts (Before Enabling Paid Services)

1. Set budget alerts at 50%, 80%, and 100% of monthly cap on Supabase, AWS/KYC vendor, and SMTP provider.
2. Never point `dev` or automated CI tests at `staging` or `prod` paid APIs.
