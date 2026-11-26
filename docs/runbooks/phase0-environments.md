# Phase 0 Environments & Runbook

## Environment Isolation

- **`dev` (Local Docker — `USD 0`):** Uses `supabase start` in local Docker (`127.0.0.1:54321` API, `54322` Postgres, `54323` Studio, `54324` Mailpit). All RLS tests and schema checks run here first.
- **`staging` (Mumbai `ap-south-1`):** Dedicated Supabase project (Pro plan from closed beta prep). Never shares keys, users, or buckets with `dev` or `prod`.
- **`prod` (Mumbai `ap-south-1`):** Dedicated Supabase project (Pro plan). Only updated via reviewed migrations in CI/CD; never edited manually.

> **Environment Status (2026-11-27):**
> - Dedicated Mumbai (`ap-south-1`) cloud `dev` project created: `Uni-Meet` (ref `nekytfbopbladbewajti`). Existing unrelated project `docsyncdocsync-backend` must **not** be linked, and the temporary Seoul project was deleted.
> - Fresh EAS project linked: `@piyush2710/uni-meet` (`bb622157-1b7d-45db-aa56-ce33e3141ece`).
> - `staging` and `prod` Supabase projects must still be created fresh in **Mumbai (`ap-south-1`)** on Pro plans before closed beta.

## Common Phase 0 Commands

```powershell
# Start local Supabase stack (requires Docker Desktop running)
npm run supabase:start

# Verify every table has RLS enabled, zero public buckets, and hardened functions
npm run check:rls

# Run full RLS + negative-gate + policy harness tests
npm run test:rls

# Run secret scan, workspace typecheck, lint, and unit tests
npm run check:secrets
npm run typecheck
npm run lint
npm test
```
