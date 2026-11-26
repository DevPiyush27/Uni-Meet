# Uni-Meet

Verified 18+ college dating and connection app (India-first, built with privacy, trust, and explicit intent by design).

## Repository Layout

- `apps/mobile/` — Expo + React Native + strict TypeScript mobile client
- `apps/admin/` — Reserved for Phase 5 moderation console (`F-23`) and web account deletion portal
- `packages/shared/` — Shared Zod schemas, env secret guards, and telemetry PII scrubbing utilities
- `config/` — Data-over-code definitions (environment guards, legal regions, sample campus schema)
- `supabase/` — Local configuration, forward-only SQL migrations, and dev-only non-PII seed fixtures
- `scripts/` — CI security gates (`verify-security-gates.sql`, `run-security-gates.mjs`, `check-secrets.mjs`)
- `tests/rls/` — Automated RLS & negative-gate test harness
- `docs/` — Security/privacy compliance, cost ledger, and operational runbooks

## Phase 0 Verification

```powershell
npm run check:secrets
npm run typecheck
npm run test
npm run check:rls
npm run test:rls
```

See [Security & Privacy Reference](docs/compliance/security-and-privacy.md) and [Phase 0 Runbook](docs/runbooks/phase0-environments.md).
