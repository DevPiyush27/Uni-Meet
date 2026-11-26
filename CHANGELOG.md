# Changelog

All notable changes to this project will be documented in this file.

## [Unreleased] - Phase 0 Foundation

### Added
- Monorepo layout (`apps/mobile`, `apps/admin`, `packages/shared`, `config/`, `supabase/`, `scripts/`, `tests/rls/`, `docs/`).
- Expo SDK 58 mobile scaffold linked with EAS project configuration, design tokens, secure storage adapter, and PII-scrubbed error monitoring wrapper.
- Phase 0 Supabase baseline migration (`legal_regions`, `colleges`, `audit_logs`) with strict RLS, revoked write grants, and dev-only non-PII seed data.
- Automated SQL security gate (`scripts/verify-security-gates.sql`) and Node RLS test harness (`tests/rls/rls-harness.test.mjs`) verifying CI fails if any table lacks RLS or any bucket is public.
- GitHub Actions CI workflow (secret scan via Gitleaks, dependency audit, typecheck, lint, unit tests, and Supabase RLS gates).
- Compliance documentation (`docs/compliance/security-and-privacy.md`), cost ledger (`docs/architecture/cost-ledger.md`), and environment runbook (`docs/runbooks/phase0-environments.md`).
