-- Phase 0 Foundation Migration
-- Security posture: default-deny RLS on every table, zero public storage buckets,
-- least-privilege grants, and strict audit logging foundation.

create extension if not exists pgcrypto with schema extensions;

-- 1. Legal regions (configuration over code; VERIFY-LEGAL items stored as metadata)
create table public.legal_regions (
  code text primary key check (code ~ '^[A-Z]{2}$'),
  display_name text not null,
  minimum_age_years smallint not null check (minimum_age_years >= 18),
  primary_data_region text not null,
  consent_text_version text not null,
  supported_locales text[] not null default array['en'],
  grievance_contact jsonb not null,
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.legal_regions enable row level security;
alter table public.legal_regions force row level security;

revoke all on table public.legal_regions from public, anon, authenticated;
grant select on table public.legal_regions to anon, authenticated;

create policy "legal_regions_select_active"
  on public.legal_regions
  for select
  to anon, authenticated
  using (is_active = true);

-- 2. Colleges (whitelisted campuses; data over code)
create table public.colleges (
  id uuid primary key default extensions.gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  display_name text not null,
  country_code text not null references public.legal_regions(code),
  city text not null,
  allowed_email_domains text[] not null check (cardinality(allowed_email_domains) > 0),
  waitlist_threshold integer not null default 500 check (waitlist_threshold > 0),
  is_active boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.colleges enable row level security;
alter table public.colleges force row level security;

revoke all on table public.colleges from public, anon, authenticated;
grant select on table public.colleges to anon, authenticated;

create policy "colleges_select_active"
  on public.colleges
  for select
  to anon, authenticated
  using (is_active = true);

-- 3. Immutable admin/security audit log (strictly server-side; zero client access)
create table public.audit_logs (
  id uuid primary key default extensions.gen_random_uuid(),
  actor_id uuid,
  actor_role text not null,
  action text not null,
  target_type text not null,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.audit_logs enable row level security;
alter table public.audit_logs force row level security;

revoke all on table public.audit_logs from public, anon, authenticated;
-- Deliberately NO RLS policies for anon or authenticated (default deny).
