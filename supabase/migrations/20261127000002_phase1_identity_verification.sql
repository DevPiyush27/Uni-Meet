-- Phase 1 Migration: Identity, College Email OTP, 18+ Gate, Unbundled Consents, and Liveness Verification
-- Security posture:
-- - Default-deny RLS on every table
-- - Sensitive DOB and internal rate-limit/OTP/underage tables completely hidden from anon & authenticated
-- - Zero raw selfie images or biometric templates stored

-- 1. Disposable email domains blocklist (server-only)
create table public.disposable_email_domains (
  domain text primary key check (domain = lower(domain) and domain ~ '^[a-z0-9.-]+\.[a-z]{2,}$'),
  created_at timestamptz not null default now()
);

alter table public.disposable_email_domains enable row level security;
alter table public.disposable_email_domains force row level security;
revoke all on table public.disposable_email_domains from public, anon, authenticated;

-- 2. Account verification state (1 account per verified college email)
create table public.accounts (
  id uuid primary key references auth.users(id) on delete cascade,
  college_id uuid not null references public.colleges(id),
  email_hash text not null unique,
  email_domain text not null check (email_domain = lower(email_domain)),
  status text not null default 'onboarding' check (
    status in (
      'onboarding',
      'age_blocked',
      'pending_selfie',
      'manual_review_liveness',
      'verified',
      'suspended',
      'deleted'
    )
  ),
  is_verified boolean not null default false,
  email_verified_at timestamptz,
  age_verified_at timestamptz,
  selfie_verified_at timestamptz,
  last_reverified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.accounts enable row level security;
alter table public.accounts force row level security;
revoke all on table public.accounts from public, anon, authenticated;
grant select on table public.accounts to authenticated;

create policy "accounts_select_own"
  on public.accounts
  for select
  to authenticated
  using (auth.uid() = id);

-- 3. Segregated private account attributes (strictly server-only; never exposed directly to clients)
create table public.accounts_private (
  user_id uuid primary key references auth.users(id) on delete cascade,
  dob date not null,
  is_18_plus boolean not null check (is_18_plus = true),
  device_hash text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.accounts_private enable row level security;
alter table public.accounts_private force row level security;
revoke all on table public.accounts_private from public, anon, authenticated;

-- 4. Minimal under-18 block ledger (stores only salted/HMAC hash; zero DOB/name/photo retained)
-- VERIFY-LEGAL: Confirm retention period for minimal minor block hashes under DPDP Act 2023.
create table public.underage_blocks (
  id uuid primary key default extensions.gen_random_uuid(),
  identifier_hash text not null unique,
  identifier_type text not null check (identifier_type in ('email_hash', 'device_hash')),
  created_at timestamptz not null default now()
);

alter table public.underage_blocks enable row level security;
alter table public.underage_blocks force row level security;
revoke all on table public.underage_blocks from public, anon, authenticated;

-- 5. Append-only unbundled consent ledger (DPDP compliance)
create table public.user_consents (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  consent_type text not null check (
    consent_type in (
      'terms_and_guidelines',
      'dpdp_privacy_notice',
      'live_selfie_verification'
    )
  ),
  legal_region_code text not null references public.legal_regions(code),
  consent_version text not null,
  granted boolean not null,
  recorded_at timestamptz not null default now()
);

create index user_consents_user_idx on public.user_consents (user_id, consent_type, recorded_at desc);

alter table public.user_consents enable row level security;
alter table public.user_consents force row level security;
revoke all on table public.user_consents from public, anon, authenticated;
grant select on table public.user_consents to authenticated;

create policy "user_consents_select_own"
  on public.user_consents
  for select
  to authenticated
  using (auth.uid() = user_id);

-- 6. Server-only OTP challenges (10m expiry, max 5 attempts, single-use replay guard)
create table public.otp_challenges (
  id uuid primary key default extensions.gen_random_uuid(),
  email_hash text not null,
  college_id uuid not null references public.colleges(id),
  code_hash text not null,
  attempt_count smallint not null default 0 check (attempt_count >= 0 and attempt_count <= 5),
  max_attempts smallint not null default 5 check (max_attempts = 5),
  expires_at timestamptz not null,
  locked_until timestamptz,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index otp_challenges_lookup_idx on public.otp_challenges (email_hash, created_at desc);

alter table public.otp_challenges enable row level security;
alter table public.otp_challenges force row level security;
revoke all on table public.otp_challenges from public, anon, authenticated;

-- 7. Server-only rate limiting buckets (per IP, device, email, and verification retry windows)
create table public.rate_limits (
  bucket_key text primary key,
  window_started_at timestamptz not null default now(),
  hit_count integer not null default 1 check (hit_count >= 0),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.rate_limits enable row level security;
alter table public.rate_limits force row level security;
revoke all on table public.rate_limits from public, anon, authenticated;

-- 8. Live selfie verification attempts (scores & timestamps only; ZERO images or biometric templates)
create table public.verification_attempts (
  id uuid primary key default extensions.gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  provider text not null check (provider in ('aws_rekognition', 'india_kyc_stub', 'dev_deterministic')),
  provider_session_ref text not null,
  status text not null check (status in ('passed', 'borderline_review', 'failed', 'underage_suspected')),
  liveness_score numeric(5,2) check (liveness_score >= 0 and liveness_score <= 100),
  face_match_score numeric(5,2) check (face_match_score >= 0 and face_match_score <= 100),
  estimated_age_min smallint check (estimated_age_min >= 0 and estimated_age_min <= 120),
  estimated_age_max smallint check (estimated_age_max >= 0 and estimated_age_max <= 120),
  created_at timestamptz not null default now()
);

create index verification_attempts_user_time_idx on public.verification_attempts (user_id, created_at desc);

alter table public.verification_attempts enable row level security;
alter table public.verification_attempts force row level security;
revoke all on table public.verification_attempts from public, anon, authenticated;
grant select on table public.verification_attempts to authenticated;

create policy "verification_attempts_select_own"
  on public.verification_attempts
  for select
  to authenticated
  using (auth.uid() = user_id);
