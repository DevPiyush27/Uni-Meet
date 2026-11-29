# Phase 1 Technical Spike: Live Selfie Verification (`F-04`)

> **Date:** 2026-11-27
> **Status:** Spike & Adapter Architecture Complete (`dev_deterministic` active locally; AWS vs. India KYC vendor selected prior to closed beta)
> **Rule:** Never store raw selfie images or persistent biometric face templates. Store only status, numeric scores, estimated age range, and timestamp.

## 1. Requirements from Brief & Skill

1. **Liveness check** (anti-spoof against printed photos, screens, masks).
2. **Face comparison** against profile photo #1 (added in Phase 2; in Phase 1 onboarding spike, session + liveness + age sanity check validates the flow end to end and links to photo #1 once uploaded).
3. **Age sanity check:** if estimated age range is `< 18`, suspend the account immediately (`status = 'suspended'`, `underage_suspected`) and route to human review.
4. **Attempt cap:** maximum **3 attempts per 24 hours** enforced server-side.
5. **Borderline routing:** borderline confidence scores route to `manual_review_liveness` instead of silent auto-accept/auto-reject.
6. **Model-training opt-out:** disable vendor retention/reuse for AI model training wherever supported.

## 2. Expo SDK 58 Integration Spike

- **Option A — AWS Rekognition Face Liveness + CompareFaces + DetectFaces:**
  - **Mobile integration path in Expo:** AWS Rekognition Face Liveness requires the AWS Amplify `FaceLivenessDetector` native/web component (either via a custom Expo development client with native Amplify bindings or a scoped HTTPS WebView session hosted on a first-party domain under Cloudflare that receives only the ephemeral `sessionId` and camera permission—keeping Expo Go compatibility intact during development and avoiding native SDK bloat).
  - **Server flow (Supabase Edge Function):**
    1. Client requests a liveness session from `verification-liveness` (`action: 'create_session'`). Edge Function checks 24h retry cap (`< 3`) and calls AWS `CreateFaceLivenessSession` with `Settings.AuditImagesLimit = 0` (no audit images stored in S3!).
    2. Client completes the liveness challenge via the Amplify FaceLiveness session UI.
    3. Client notifies `verification-liveness` (`action: 'evaluate_session'`). Edge Function calls `GetFaceLivenessSessionResults` (in-memory `ReferenceImage` bytes only, `AuditImagesLimit = 0`), passes `ReferenceImage` directly in memory to `CompareFaces` (against profile photo #1 bytes fetched ephemerally in Phase 2) and `DetectFaces` (`AgeRange`), discards image bytes immediately, and writes ONLY scores + status + timestamp to `verification_attempts`.
  - **Data residency check (`VERIFY-LEGAL`):** Re-verify before production whether AWS Rekognition **Face Liveness** specifically is available in Mumbai (`ap-south-1`). If `Face Liveness` requires calling `us-east-1` or `ap-south-1` lacks the endpoint, processing raw ephemeral selfie frames outside India requires `VERIFY-LEGAL` cross-border DPDP review or switching to **Option B**.
  - **Training opt-out:** Configure AWS Organizations AI Services Opt-Out Policy to opt out all Rekognition APIs from AWS service improvement/model training.
- **Option B — India-Hosted KYC / Liveness Vendor (e.g., HyperVerge, Signzy, IDfy):**
  - Keeps 100% of ephemeral biometric processing inside India (`ap-south-1`) and ships mobile SDKs/WebView flows tailored for low-end Android devices.
  - Obtain written DPA confirming zero selfie retention after decision and zero model training before beta.

## 3. Thresholds & Deterministic Routing Policy

- **Pass:** `livenessScore >= 85` AND (`faceMatchScore === null` during pre-photo spike OR `faceMatchScore >= 85`) AND `estimatedAgeMin >= 18`.
- **Underage Suspected (highest priority):** `estimatedAgeMax < 18` OR `estimatedAgeMin < 16` -> immediately set `accounts.status = 'suspended'`, `is_verified = false`, insert `audit_logs` alert (`underage_liveness_signal`).
- **Borderline Manual Review:** passes underage check, `livenessScore >= 60`, and either `livenessScore < 85` or (`faceMatchScore !== null && faceMatchScore >= 70 && faceMatchScore < 85`) or `estimatedAgeMin < 18` -> set `accounts.status = 'manual_review_liveness'`.
- **Fail:** `livenessScore < 60` or (`faceMatchScore !== null && faceMatchScore < 70`) -> `status = 'failed'` (user may retry up to 3 times per 24h).

## 4. Cost Estimate (Per User)

- Brief baseline (AWS Rekognition): `~USD 0.015` (Face Liveness) + `~USD 0.001` (CompareFaces) + `~USD 0.001` (DetectFaces) = **`~USD 0.017` per attempt**.
- Worst-case 24h cap (3 retries): **`~USD 0.051` per user**.
- **At 1k / 10k / 100k onboarded users (assuming 1.2 avg attempts/user, to be re-verified quarterly):**
  - 1k users: `~USD 20.40` one-time onboarding cost (`~₹1,700`).
  - 10k users: `~USD 204` (`~₹17,000` spread across growth months).
  - 100k users: `~USD 2,040` (evaluate volume pricing / India KYC bulk tiers before 100k scale).
