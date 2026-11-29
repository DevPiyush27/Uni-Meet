# Security and Privacy Reference (India-First, Global-Ready)

> **Status:** Phase 0 Baseline (`v0.1`)
> **Owner:** Engineering & Privacy Lead (`VERIFY-LEGAL` items require Indian counsel confirmation before closed beta with real students)

## 1. Threat Model (Top Risks & Mitigations)

1. **Stalking & unwanted campus visibility**
   - **Threats:** Guessing who liked/crushed, enumerating hidden profiles, discovering blocked users via timing/errors, extracting photo EXIF/GPS, scraping signed photo URLs.
   - **Controls:** Server-side discovery/matching (`Edge Functions` / RPCs only), identical response shapes & constant-work branches for non-mutual crushes, bidirectional block & stealth filters inside every query, EXIF stripping on upload, private buckets with short-lived authorized signed URLs, zero GPS coordinates stored.
2. **Underage (<18) access**
   - **Threats:** Minors falsifying DOB, using borrowed campus credentials, or slipping past visual checks.
   - **Controls:** Hard 18+ DOB gate deleting onboarding state and logging minimal block record (`VERIFY-LEGAL` retention); live selfie liveness + age sanity check suspending any suspected <18 account immediately for human review + deletion.
3. **Fake accounts, catfishing, & ban evasion**
   - **Threats:** Disposable domains, non-students, stolen photos, bots mass-liking, banned abusers re-registering.
   - **Controls:** Whitelisted campus email domains + disposable-domain blocklist, 6-digit OTP with 10m expiry / 5 tries / IP+device rate limits, live liveness + face match against profile photo #1, Play Integrity / App Attest checks + device bans in Phase 1+. Default **off** for persistent biometric face templates until explicit consent + legal review (`VERIFY-LEGAL`).
4. **Media & storage leakage ("Tea"-class failure)**
   - **Threats:** Public buckets, predictable storage paths, retained ID/selfie photos, curious admins exporting bulk data.
   - **Controls:** CI gate failing on any `public = true` bucket; owner-UUID path prefixes; separate encrypted manual-review bucket with access logging and auto-deletion (target 24h, max 7 days, `VERIFY-LEGAL`); admin console requires 2FA, blurs media by default, blocks bulk export, and logs every action to `audit_logs`.

## 2. Security Gates (Non-Negotiable Pre-Merge Checks)

1. Every table in `public` has RLS enabled (`relrowsecurity = true`) and tested across `anon`, `authenticated` (user A/B/blocked), and `service_role`.
2. Zero storage buckets have `public = true`.
3. Zero permissive `USING (true)` RLS policies (`scripts/verify-security-gates.sql` enforces explicit predicates).
4. Every `SECURITY DEFINER` function pins `SET search_path` and revokes `EXECUTE` from `public` and `anon`.
5. Zero secrets in git history, client bundle (`EXPO_PUBLIC_*`), logs, or crash reports (`gitleaks` + `assertNoForbiddenPublicKeys` + `scrubTelemetryData`).

## 3. India DPDP Act 2023 & DPDP Rules 2025 Checklist (`VERIFY-LEGAL`)

- **Effective Timeline:** Rules notified 13 Nov 2025; Consent Manager provisions from 13 Nov 2026; primary obligations enforced from **13 May 2027**. Build to full enforcement from day one.
- **Itemized Notice & Unbundled Consent:** Clear, plain-language itemized notice before consent (English + regional options); separate toggles (no dark patterns/bundling); every consent change logged with `version` and `timestamp`; withdrawal as easy as grant.
- **Data Minimization & Purpose Limitation:** Collect only fields strictly required for shipped features; erase once purpose is served or consent withdrawn.
- **User Rights:** In-app access/view, correction, full deletion (`F-22`), grievance redressal (`F-21`), and nominee flow (`VERIFY-LEGAL` mechanics).
- **Security Safeguards & Breach Notification:** Encryption in transit & at rest, access logging, breach notification runbook (`~72h` detailed report expectation under DPDP Rules 2025 — `VERIFY-LEGAL`; CERT-In 6h reporting & log-retention rules — `VERIFY-LEGAL`).
- **Grievance Officer & Entity Details (`F-21`):** `VERIFY-LEGAL` — currently placeholder in `config/legal-regions.json` until founder confirms entity and officer name/email.

## 4. Data Retention Schedule (`VERIFY-LEGAL`)

| Data Category | Storage Location | Target Retention | Deletion / Purge Mechanism |
|---|---|---|---|
| Live selfie verification media (`F-04`) | Ephemeral memory / short-lived private object | **Immediate delete** after decision (store result, score, timestamp only) | Synchronous delete + TTL sweep |
| Manual student ID + selfie (`F-03`, deferred to **P1**) | Dedicated encrypted private bucket | Target **24h**, hard cap **7 days** post-decision (`VERIFY-LEGAL`) | Scheduled purge job + audit log |
| Under-18 block marker (`F-02`) | `*_private` minimal hash/block record | Minimal duration required to prevent re-signup (`VERIFY-LEGAL`) | Counsel-verified purge rule |
| Profile, photos, likes, crushes, chat | Private Postgres + private storage | Active account lifetime; purged on account deletion | Immediate hide -> hard-delete job + storage purge |
| Moderation / abuse / ban audit logs | `audit_logs` (server-only) | Safety/legal compliance window (`VERIFY-LEGAL`) | Scheduled review |
| Telemetry & crash logs | Sentry / PostHog (PII scrubbed) | 30–90 days (`VERIFY-LEGAL` vs CERT-In log rules) | Vendor TTL |

## 5. Incident Response Runbook (Summary)

1. **Detect & Contain:** Alert from Sentry/CI/moderation; revoke compromised keys/tokens, disable affected Edge Function or bucket policy immediately.
2. **Preserve Evidence:** Snapshot immutable logs without leaking PII; if CSAM or credible physical threat is detected, freeze processing, preserve encrypted evidence, and escalate immediately to founder + counsel (`VERIFY-LEGAL` mandatory reporting).
3. **Assess Scope:** Identify affected users, tables, and whether personal data left India (`ap-south-1`).
4. **Notify (`VERIFY-LEGAL`):** Notify founder immediately; prepare DPDP Board + affected user notices (~72h detailed window under DPDP Rules 2025) and CERT-In incident notice (6h window if applicable) with legal counsel.
5. **Remediate & Post-Mortem:** Ship fix + regression test + update CI security gates before restoring affected flow.

## 6. Store Review Compliance Checklist (Apple & Google)

- **UGC Safety (Apple & Google):** Content moderation/NSFW filtering on upload, report + block on every profile & chat screen, timely moderation SLAs (1h–24h safety/underage), published Grievance/support contact, zero "hookup" positioning.
- **NCII Proactive Prevention (Apple Oct 2026 rules):** Proactive upload filtering, dedicated NCII report category, instant permanent ban + rapid removal workflow.
- **Account Deletion (Apple & Google):** In-app deletion (`F-22`) **and** public web-based deletion endpoint (`apps/admin` Phase 5) without requiring support emails.
- **Data Safety / Privacy Nutrition Labels:** Must match `config/legal-regions.json` and zero ad SDKs / zero cross-app tracking.
